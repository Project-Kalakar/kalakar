# KALAKAR — DATA MODEL SERIES · HANDOFF v33 · STANDING BUILD ORDER

Read this whole file, then **begin work immediately**. Do not ask me whether to start, do not
ask me to confirm scope, do not wait for approval at any point. Everything you need to decide
is in this file, in `DM-00_DIGEST.md`, and in the project sources. Where something is genuinely
undecided, §11 tells you how to decide it yourself.

---

> # ▶ DM-09, DM-04 and DM-08 v1.2 shipped. NEXT: DM-02, then DM-01 — two tables still out of months
>
> **v33 (19 November 2026, same session): DM-08 v1.2** — 176 of 176 (160 + S01–S16), 46 pages.
> `add_tracking_event_month` (July 2026 – December 2027; owner, index names, grant, guard and the
> dedup trigger's ALWAYS state per month). **And a second Tier-1 defect, found building it:**
> `tracking_event_no_double_append` was unique on `(consignment_id, source_event_id, recorded_at)` —
> `recorded_at` the partition key **and** a clock default — so a courier callback redelivered three
> seconds later was a second row (proved as the app role, every trigger live; S16 is accepted by
> 1.1). v1.0's K12 "passed" only because its fixture repeated K01's instant to the microsecond. Now
> `tracking_event_once` (unpartitioned, PK `(consignment_id, source_event_id)`) written by an AFTER
> INSERT trigger on the log — DM-04's `gateway_event_seen` made unforgettable; the dead index is
> removed; dropping the new key makes S02 accepted (sole guard). No departure; 14 of 16 S fail on 1.1
> (S06, S15 pass on both). Four mid-token breaks **inherited from v1.1** remain (p6
> `cluster.batch_weekday`, p38 `kalakar.supply.artisan.v1`, `logistics.piece_projection`, p42
> `discrepancy_open_queue`) — fix at DM-08's next revision. v1.1 deleted after checksums matched.
>
> **v32 (19 November 2026, same session): DM-04 v1.2** — 64 of 64 (55 + H01–H09), 20 pages.
> `app.add_gateway_event_month(date)` makes every month (owner, `_pk` key name, grant, guard), August
> 2026 – December 2027; the key stays `(recorded_at, gateway_event_id)` **by decision**: a repeat
> delivery is meant to be its own row (`duplicate_ignored`) and the double capture is refused by the
> global `gateway_event_seen`, so the arrival instant is the fact. **No departure** — v1.1's 55 pass
> unchanged; 8 of 9 H fail on 1.1 (H03, January 2028, passes on both). A planted copy without the
> owner line turns H08/H09 red. The duplicated "After this revision" box and two inherited
> "handoff" citations were removed. Scripts `dm04v12.py`, `revise04_v12.py`. v1.1 deleted after
> checksums matched. **DM-08's `tracking_event` is the same shape as DM-04's** (a per-month dedup
> index already named, §8 "name the widening") — expect the months-only fix there too, and decide
> its key the same way. DM-02's `auth_event` is the DM-09 shape (key change + migration).
>
> **The session of 19 November 2026 (second) found a Tier-1 defect no list had, and shipped DM-09.**
> - **The horizon check, done by executing rather than grepping** (`_revision_tools\horizon.sh`):
>   every PostgreSQL schema built from empty and each range-partitioned table's last bound read from
>   `pg_inherits`. Every `processed_event`, DM-17's `audit_record` and DM-18's promise tables run to
>   December 2027. **Five append-only families were hand-typed and had already ended:**
>   DM-04 `gateway_event` (Sep 2026 — no payment webhook can be recorded), DM-09 `stock_movement`
>   (Sep 2026), DM-02 `auth_event` (Sep 2026), DM-01 `detokenisation_log` (Sep 2026 — nothing can be
>   detokenised, so nothing sent), DM-08 `tracking_event` (Oct 2026 — no courier scan, so no delivery,
>   so no payout clock). None has a DEFAULT partition; none has a month function; DM-00 §24 says "a
>   scheduled job creates next month's partition" and no document specifies that job. v30's grep
>   (`unnest(ARRAY['20`, `generate_series`, `'2027-0`) could not see them: they are literal
>   `FOR VALUES FROM (...)` lines.
> - **DM-09 v1.2** — 175 of 175 (150 + S01–S25), 43 pages, plus **`DM-09_migration_v1_2.sql`**,
>   executed, V01–V09. `stock_movement` partitioned by its own UUIDv7, the ID alone its key, a v7 CHECK
>   and `stock_movement_id_is_occurrence` (DM-17's floor form), no clock default; months July 2026 –
>   December 2027 through **`app.add_stock_movement_month(date)`** — owner-only, and it sets the owner,
>   guard, grant and index names itself, so the job's month cannot differ from the schema's (S23). The
>   receipt, FEFO and commitment guards **decline a posted ID** so a retry meets the key (§7). Two
>   departures (IDs re-minted; N07's pattern); 18 of 25 S fail on 1.1; the 99-message refusal audit is
>   byte-identical 1.1 ↔ 1.2. Four inherited layout defects fixed; the 1.1 record's "handoff's §12b"
>   reworded. v1.1 deleted once v1.2's checksums matched on the laptop.
>
> **NEXT, in order** — each is the same fix as DM-09's months (a `add_<table>_month` function that
> owns, guards, grants and names; months to December 2027; an assertion that the last month exists
> and that a job-made month is owned and guarded), plus what that document already owed:
> 1. ~~**DM-04 v1.2** — `gateway_event`~~ — **shipped (v32)**; key kept, by decision (above).
> 2. ~~**DM-08 v1.2** — `tracking_event`~~ — **shipped (v33)**, with the dedup defect (above).
> 3. **DM-02 v1.2** — `auth_event`: the horizon **and** v30's item (the producer's UUIDv7, DM-00 2.5
>    §11, into §11's register by citation). One revision; reuse DM-09's migration file as the template.
> 4. **DM-01 v1.2** — `detokenisation_log`: the horizon, **and** seed the `pseudonymous` class and the
>    `_pid` mint (DM-00 2.5 §14); open item 3.
> 5. **DM-14 v1.2** — conform `kill_switch` (rename `kill_switch_known_switch` → `kill_switch_known`,
>    add `kill_switch_changer_format` and the guard; its seed's `system:migration` becomes `seed:DM-14`).
> 6. **DM-05 v1.2** — `artisan_self_registration` switch. **DM-16 v1.2** — `support_assistant`
>    switch, MongoDB form (§23). **DM-18 v1.2** — the switch guard trigger (low; fold into its next).
> 7. Unchanged: DM-06 open item 6, DM-07 open item 7, DM-17 item 12; §12c's sourced items; the
>    three launch prerequisites `pricing.bands` v2, `media.intake` v1, `notification.delivery` v1.
>
> **Before each: rerun `horizon.sh`** (it builds every schema and prints each range family's last
> month) — and after it, so the revised document's row reads 2028-01-01.
>
> **Cleaned 19 November 2026, at the user's request.** On the laptop: every `_to_delete\` folder,
> DM-00's PDFs v1.1–v2.4, handoffs v18–v30, `old blueprint\` and the 1.0 blueprint PDF were deleted —
> each document's folder holds only its current version, and DM-00 holds 2.5, its source, the digest
> and the switch primitive. In the project: every superseded doc (v1.0 sources, duplicate digests,
> old DM-00 sources, handoffs v14, v15, v30) was deleted and the current set written (§2 "In project
> context"). **From now on, delete a superseded version as soon as its successor's checksums match on
> the laptop** — deletion in the connected folder needs `device_request_delete_permission` once per
> session, and was granted and worked this time.

> **DM-09 v1.2's set is the newest PostgreSQL errata template** (`_revision_tools\`):
> `dm09v12_schema.py` (exact pairs on v1.1's schema), `remint.py` + `dm09v12_tests.py` (departures
> applied by position, not global replace — the suite reuses literals across tables; writes the v1.2
> suite, `old_dep.sql` and `old_plus_s.sql`), `gen_s.py` → `dm09_s.sql` (IDs computed from each
> row's instant), `revise09_v12.py` (HTML pairs; re-cuts any listing whose body changed, and checks
> every listing is a **contiguous** cut — set membership is not enough), `horizon.sh`,
> `catalogue_sig.sql` (V09's catalogue signature), `dm09_hist.sql`, `dm09_mrun.sh`, `dm09_v09.sh`.
> **Every script is on the laptop.** `Technical execution\_revision_tools\`
> holds them; **before DM-09 v1.2, DM-14's set was the last PostgreSQL template**: `dm14_schema.py`,
`dm14_tests.py` (one departure as an exact pair, then `dm14_new.sql` with the U-series
`dm14_c.sql` spliced at `-- @C@`, before the report; writes the v1.1 suite and v1.0's suite plus
the new blocks), `assemble14.py`, `revise14.py`, `handoff27.py`, `run14.sh` (rebuild under the
real database name, run, summarise `t.result`) and `coverage14.py`; the verified transcription is
in `sources\dm14_parts\`. Before it, **DM-13's set**: `dm13_schema.py`,
`dm13_tests.py` (four departures as exact pairs; block A inserted after B10, where a bundle is
still free, and block B with the C-series spliced at `-- @U@` before the report; writes the v1.1
suite, the old suite with departures only, and v1.0's suite plus the new blocks), `dm13_a.sql`,
`dm13_b.sql`, `dm13_u.sql`, `assemble13.py` (pass a third argument to reproduce v1.0's unexpanded
markers), `revise13.py`, `run13.sh` (rebuild, run, summarise `t.result`), `coverage13.py` and
`wdiff.py`; the verified transcription is in `sources\dm13_parts\`. Before it, **DM-12's set**: `dm12_schema.py`,
> `dm12_tests.py` (departures as exact pairs, then appends `dm12_new.sql` with `dm12_u.sql` spliced
> in at `-- @U@`, and writes a second file — v1.0's suite unchanged plus the new blocks — to run on
> v1.0's schema), `assemble12.py` (the transcription with listings by marker) and `revise12.py`.
> Before it, **DM-07's set was the nearest PostgreSQL template**: `dm07_schema.py`,
> `dm07_tests.py` (adds `test.refuses_by` with the sole-cause audit inside it and a
> wrongly-accepted statement rolled back, plus `test.z_verdict`), `revise07.py`, and
> `midtoken2.py` (the scan with no length floor). DM-06's set (`dm06_*.py`, `revise06.py`,
> `run06.sh`) is the same method with a `_t.result` harness. **DM-11's suite is its own harness —
> read it before reusing either.** `pgup.sh` on the laptop now names `/home/claude/pgdata` (v25; it
> named `/home/claude/w/pg` until DM-12's session deleted that by accident, §7).
>
> **The executed files are on the user's computer**, in
> `C:\Users\swayam\OneDrive\Desktop\E-commerce Startup Strategy\Technical execution\Kalakar Detailed execution docuemnts\DM-nn\`. A document's folder holds **only its current version** (`v1.1\`, `v1.2\`) — the user asked
> for superseded files to be deleted once the new copies are verified on the laptop by checksum.
> Stage them, work, commit the new files to `DM-nn\v1.x\`, compare md5 on the laptop with
> `device_bash`, then delete the old version's folder. Deletion needs one permission prompt per
> session (`device_request_delete_permission` on `Technical execution`). The project was emptied
> to its starting set on 19 November 2026 (about 0.3 MB of 2 MB used); deliver to the folder and in
> chat, and replace `KALAKAR_HANDOFF_vNN.md` in the project with each new handoff.
>
> **The scripts that did the work are reusable** (§8): `revlib.py`, a per-document set, `run.sh`,
> `render.sh`, `r1.sh`, `midtoken.py` and `midtoken2.py`. All are on the laptop in
> `Technical execution\_revision_tools\` — stage that folder first. `run.sh` expects PostgreSQL on
> `/tmp:5433` and `/tmp/pgup.sh` (§5); PostgreSQL 16.15 was already installed in the November
> containers, WeasyPrint was not (`pip install`, §5) — check `ls /usr/lib/postgresql` first.
> **Put the cluster outside the working directory** (`/home/claude/pgdata`): DM-12's session
> named a page-image folder `pg` beside a cluster in `w/pg`, and `rm -rf pg` deleted it (§7).
> Run `midtoken2.py` on the shipped v1.0 PDF before revising and on every render.
>
> Each errata revision is a document revision under the same method (§4): schema first,
> executed; the old suite unchanged; one assertion per erratum, failing on 1.0's files and
> passing on 1.1's; render and ink scan; verify from empty; deliver; then the next handoff.
> **Write the next handoff before opening the next document** (§4a) — v23 was written that way,
> straight after DM-10 and before DM-11 was opened, v24 straight after DM-11, and v25 straight
> after DM-12, v26 straight after DM-13, v27 straight after DM-14, v28 straight after DM-15, v29 straight after DM-16, and v31 straight after DM-09 v1.2. **DM-11's set
> is now the nearest PostgreSQL template for a document with its own `t.no`/`t.ok` harness**:
> `dm11_schema.py`, `dm11_tests.py` (adds `t.sole` — the refusal, then the constraint dropped and
> the statement rerun, which must be accepted — plpgsql helpers so the file loads on v1.0's
> schema, and the Z probes), `dm11_u.py` (the U-series generator) and `revise11.py`. DM-10's set — `dm10_schema.py`,
> `dm10_tests.py`, `revise10.py` (with a `jscolor` for `.js` listings), `run10.sh` — is the
> MongoDB template for DM-15 and DM-16.

---

DM = Data Model. The series is DM-00 through DM-18, nineteen documents.

## 1 · WHAT THIS IS

Kalakar is a platform selling handmade objects from India's craft traditions, with a
verified-provenance model: every piece is traceable to a named maker who is paid a fixed rupee
rate seven days after confirmed delivery.

A **System Blueprint** is the authority: 20 services, 45+ numbered decisions D-01…D-45, 17
flows F-01…F-17, a chart of accounts, a retention schedule. From it I am producing a
**19-document data model series** — one per service database, plus a foundations document.

These are not sketches. Each document is a build-ready specification: real DDL that has been
executed, real constraints proven to refuse what they claim to refuse, and the reasoning behind
every decision written out so a developer understands *why*, not just *what*.

---

## 2 · WHERE THINGS STAND

### Delivered — the whole series (19 PDFs, 798 pages, 310 tables and collections plus 6 index templates, 4,108 assertions)

| Doc | Service | Pages | Tables | Assertions |
|---|---|---|---|---|
| DM-00 Foundations & Conventions **v2.5** | — | 89 | — | 14 (the switch primitive) |
| DM-01 Privacy Vault **v1.1** | SVC-20 | 42 | 22 | 72 |
| DM-02 Identity & Access **v1.1** | SVC-01 | 34 | 21 | 71 |
| DM-03 Ledger & Payout **v1.1** | SVC-13 | 24 | 13 | 64 |
| DM-04 Payment & Invoicing **v1.2** | SVC-10 | 20 | 12 | 64 |
| DM-05 Artisan **v1.1** | SVC-02 | 20 | 10 | 64 |
| DM-06 Piece & Sibling Sets **v1.1** | SVC-03 | 43 | 13 | 214 |
| DM-07 Provenance **v1.1** | SVC-04 | 46 | 10 | 212 |
| DM-08 Batch & Logistics **v1.2** | SVC-11 | 46 | 16 | 176 |
| DM-09 Hub Operations & Stock **v1.2** | SVC-12 | 43 | 15 | 175 (+ 9 migration, V01–V09) |
| DM-10 Catalogue & Craft Taxonomy **v1.1** | SVC-05 | 50 | 13 | 179 |
| DM-11 Availability & Reservation **v1.1** | SVC-08 | 36 | 12 | 202 |
| DM-12 Order **v1.2** | SVC-09 | 31 | 15 | 239 |
| DM-13 Corporate **v1.1** | SVC-14 | 37 | 21 | 385 |
| DM-14 Campaign & Merchandising **v1.1** | SVC-19 | 33 | 16 | 345 |
| DM-15 Media & Search **v1.1** | SVC-07, SVC-06 | 47 | 8 + 6 templates | 304 |
| DM-16 Notification & Support **v1.1** | SVC-15, SVC-17 | 49 | 19 | 556 |
| DM-17 Audit & Analytics **v1.2** | SVC-18, SVC-16 | 46 | 8 + 13 ClickHouse | 307 |
| DM-18 Engines & Event Catalogue **v1.1** | ENG-01…ENG-06 | 62 | 53 | 479 |

(Page total recomputed from the table: v11's "515" did not match its own rows, which sum to 517.
DM-17's 297 = 202 PostgreSQL + 28 from the Python Merkle verifier + 67 ClickHouse (v1.0: 193 + 28 + 59); its thirteen
ClickHouse tables each have a Null-engine landing twin, counted with it. DM-18's 53 are eighteen
definitions instantiated across six databases — rule_version and outbox six times, processed_event
five, the saga set of seven four times — and its 454 assertions are ENG-01 153, ENG-02 34, ENG-03 26,
ENG-04 54, ENG-05 40, ENG-06 147. The page total moved from 658 to 724: DM-00 grew 83 → 87, DM-18 added 62; DM-17 v1.1 took it to 726, DM-03, 04, 08 and 09 v1.1 to 739, DM-01 v1.1 to 743, DM-02 v1.1 to 747, DM-05 v1.1 to 752, DM-06 v1.1 to 760 and DM-07 v1.1 to 768; DM-10 v1.1 kept 50; DM-11 v1.1 took it to 771, DM-12 v1.1 to 775, DM-13 v1.1 to 782, DM-14 v1.1 to 785, DM-15 v1.1 to 787 and DM-16 v1.1 to 789. The assertion total moved
3,418 → 3,497 → 3,507 → 3,506 → 3,519 → 3,585 → 3,644 → 3,655 → 3,708 → 3,791 → 3,904 → 3,976 → 3,999 → 4,019. **Four v1.0 counts were wrong** and the v1.1 rows are what the files hold (§7):
DM-03 claimed 60 and held 46; DM-04 claimed 53 and held 41; DM-08 and DM-09 reported 129 and 108
while holding 142 and 122, because their grant-matrix tests never recorded. **A fifth:** DM-01
claimed 62 and held 47; v1.1 holds 72. **A sixth:** DM-02 claimed 72 and held 53 (fifty calls and
three structural gates); v1.1 holds 71. **A seventh:** DM-05 claimed 51 and held 38; v1.1 holds 64.
**DM-06's 148 was true** — the first v1.0 cover that matched its file; v1.1 holds 214.
**DM-07's 153 was true too** — but two of them failed on the day it was counted (§7); v1.1 holds
212. **DM-10's 168 was true**, and all 168 still pass; v1.1 holds 179. The unrevised rows above are
still their covers' claims. **DM-11's 149 was true** and all still pass; v1.1 holds 202 — but its
fixtures are dated October 2026, so it would have run 149 of 149 while the service it describes
failed every consumer insert from 1 January 2027. **DM-12's 152 was true** and passed on the day,
with the same expiry; v1.1 holds 235. **DM-13's 272 was true** and passed on the day, with the
same expiry; v1.1 holds 385. **DM-14's 273 was true** and passed on the day; its factory ran to
June 2027; v1.1 holds 345. **DM-15's 281 was true** and passed on the day; v1.1 holds 304. **DM-16's 536 was true** too; v1.1 holds 556. **v31:** DM-09 v1.2 took pages 793 → 796 and assertions 4,058 → 4,083 (DM-04 v1.2 then 797 and 4,092; DM-08 v1.2 798, 4,108 and a sixteenth table, `tracking_event_once`); its migration's nine V assertions are shown in its row and not in the total, as DM-00's switch assertions are.)

**Current versions, 19 November 2026: the System Blueprint is at revision 1.2** (73 pages, amendments
51–53; `Kalakar_System_Blueprint_v1.2_source.html` and `.pdf` at the `Technical execution\` root)
**and DM-00 at revision 2.5** (89 pages; banner of v30). The two paragraphs below describe 1.1 and
2.4 as they shipped and are kept for their history.

**The System Blueprint was at revision 1.1** (72 pages, from 61): the fifty amendments applied by
section, §09's topic map transcribed from DM-18 §13 (twenty topics, 106 events published, two
added), and a new §29 amendment record mapping 1–50 to the document that raised each. Files:
`Kalakar_System_Blueprint_v1.1_source.html` and `Kalakar_System_Blueprint_v1.1.pdf`, built by an
edit script from revision 1.0's project source (§8).

**DM-00 is at revision 2.4** and supersedes 2.3 completely. Seventy-seven amendments, recorded in
its §26 amendment records — six raised by DM-01, four by DM-06, five by DM-07, six by DM-08 and
DM-09 together, ten by DM-10, six by DM-11, one by DM-12, three by DM-13, five by DM-14, six by
DM-15, six by DM-16, eight by DM-17, ten by DM-18 and one by DM-01's revision 1.1.
**Revision 2.4** (November 2026, DM-01 v1.1) adds §06's `principal_` (thirty-five): DM-18 §13
keys all five privacy events by the principal, which had no display form. It also closes §26
item 5 — blueprint 1.1 applied amendment 3, so DM-00 and its authority now agree on the key
per `(principal, retention class)` — and the cover's GOVERNED BY now names blueprint revision
1.1, which no DM-00 cover had done. The digest was reissued and replaced in the project. **The
§21 flag-table primitive (§12b "DM-00") was not carried**: 2.4 was kept to what DM-01 needed. **Revision 1.6's first amendment is
the most serious this series has made: DM-00 §15's `processed_event` did not deduplicate** (§7).
Instantiate the 1.6 form, `PARTITION BY RANGE (event_id)` keyed `(consumer_group, event_id)`.
Revision 1.7 adds §04's reserved-word rule: `customer_order.order_id`. Revision 1.8 adds §06's
`corpord_` prefix (thirty) and §19's `corporate.self_serve_ceiling`, shipped with no version.
Revision 1.9 adds §06's `theme_` (thirty-one), §11's `margin_simulation` (register of eighteen, a fifth
argued extension), §19's `campaign.volume_tiers` (no version) and §20's
`system:campaign.theme_activator`.
**Revision 2.0** (DM-15) adds §17's projection-store form for OpenSearch, §19's `media.intake` (no
version) and **§23's document-store form of effective-dated configuration** (permanent versions,
effective at approval), §20's five `system:media.*` principals, §23's permanent register of four
(`intake_rule_version`, `purge_record`) and two MongoDB traps. It also widened §20's principal
column, under which `system:availability.staleness_sweeper` had run since 1.6.
**Revision 2.1** (DM-16) adds §06's `notif_` and `article_` (thirty-three), **§14's suppression
digest — not a blind index; written by the vault before key destruction, stored beside nothing**,
§19's `notification.delivery` and `support.sla` (both no version), §20's seven notification and
support principals, §23's permanent register of eleven, three MongoDB traps, and **a corrected
§23 sentence: invariant pipelines are stored as JSON text, not "as documents", which the server
refuses** (DM-10 had always done it right).
**Revision 2.2** (DM-17) partitions §11's `audit_record` by the producer-minted `audit_id` (the
2.1 form put `clock_timestamp()` in the key, so a redelivery could never conflict) and adds three
tables to the register (twenty-one, eight argued extensions); fixes §13's canonical form
(presence bytes, maps) and names RFC 6962's tree, `hash_algo = 'sha256-rfc6962'`; says how §14's
`_pid` is minted and that it never sits beside an `_id`; **makes §15's topic rule part of the
outbox primitive, with one exception — `AuditRecorded` on `kalakar.platform.audit.v1`, key
`^audit_[0-7]…{25}$`** — and "an outbox in every service that publishes" (Audit has none); adds
§17's ClickHouse projection form, §19's `audit.retention`, §20's three audit principals, and
corrects the worked display ID in §06/§16/§17, which did not encode its key.
**Revision 2.3** (DM-18) adds §05's fourth confidence, `promise_confidence` (ENG-04); §06's
`comm_` (thirty-four); four tables to §11's register (twenty-five, twelve argued extensions:
`compensation_log`, `promise_computation`, `promise_computation_piece`, `commission_piece`); **the
third naming case and Gate 4 match a numbered generated name (`_fkey1`)**; §15's audit key starting
0–7 in the listing, and an outbox in every engine; §16's payload catalogue (DM-18 §13); **§18's
derived step key `saga_ref:step_name:attempt` and the attempt rule**, reference tables for the
saga vocabulary, and `compensation_log` append-only; §19's five engine rule sets, `pricing.bands`
pinned by its consumers, and **a body check that returns false, never NULL**; §20's seven engine
principals and the engine rule-set seeds.
Revision 1.5 rewrote §23 (MongoDB); the digest's §9a is the short form. All four MongoDB
services are specified (DM-10, DM-15, DM-16); DM-18 is PostgreSQL throughout.

**DM-10 is the first document written for MongoDB, and its scripts are `.js`, not `.sql`.**
The v6 build order said SVC-05 was PostgreSQL; blueprint §10, DM-00 §10 and DM-00 §23 all say
MongoDB, and the blueprint governs. Its executable files are `DM-10_schema.js` and
`DM-10_behavioural_tests.js`, run in the legacy `mongo` shell against MongoDB 3.6.8.

**One of revision 1.4's amendments reaches backwards.** §11's naming correction was incomplete
in 1.3: it covered Shape A only, and Shape B and the §15 `processed_event` primitive carry the
identical defect — which means **DM-01 through DM-07 all ship with PostgreSQL-chosen constraint
names on their partitions**. Each needs the rename block added at its next revision. Nothing is
broken at runtime; §04's promise that a developer never meets a generated name at three in the
morning is what is broken, and Gate 4 now catches it.

### Remaining

**v31: the banner's list** — DM-04, DM-08, DM-02, DM-01 (the five expired month families, DM-09's
shipped), then DM-14, DM-05, DM-16, DM-18 (DM-00 2.5's switch items). ~~DM-09~~ shipped as v1.2.
v30's list was: the banner's second errata round (DM-09, DM-02, DM-01, DM-14, DM-05, DM-16, DM-18), each
raised by DM-00 2.5. The 4,058 is the eighteen documents' suites; DM-00's 14 switch-primitive
assertions are shown in its row and not in the total. Before v30:
No data-model document, and no errata revision §12b named: ~~DM-15~~ and ~~DM-16~~ (**shipped as v1.1**). The held items are the banner's (
§12b). The errata revisions (banner, §12b). ~~The blueprint reissue~~ — shipped
as revision 1.1.

**When revising a document, confirm the mapping against the digest's §1 map first.** DM-02's
closing box once said "next: DM-03 Artisan" when DM-03 is Ledger & Payout and Artisan is DM-05.

### In project context

The project's knowledge store is 2 MB and the current sources total 3.9 MB, and a project upload of
a file must pass through the session in full. So **the project holds the starting set; every
source, executed file and PDF — the authorities included — lives on the laptop**, and a revision
stages what it needs from there. Rewritten 19 November 2026:

- `KALAKAR_HANDOFF_v33.md` — this file.
- `DM-00_DIGEST.md` — **read first.** The conventions condensed to what a later document must
  instantiate, reissued with DM-00 2.5. It has **no authority**: if it and DM-00 disagree, DM-00
  governs and the digest is a defect to fix. **Never cite the digest in a document** — citations
  go to `DM-00 §n`.
- **On the laptop, stage at the start of a session:** `Kalakar_System_Blueprint_v1.2_source.html`
  (the authority, at the `Technical execution\` root); `DM-00\DM-00_Foundations_and_Conventions_v2_5_source.html`
  (exact primitive DDL and anything borderline); `DM-18\v1.1\DM-18_…_v1.1_source.html` (**its §13 is
  the event catalogue**, the source of every consumer-list erratum; §15 lists each document's
  errata); `DM-17\v1.2\DM-17_…_v1.2_source.html` (its §03 is the `AuditRecorded` contract every
  outbox must admit). The user may also upload these four to the project by hand (about 1.1 MB).
- `claude/KALAKAR_SEED_BUILD_PLAN_v1.md`, `claude/KALAKAR_BUSINESS_REVIEW_v1.md`.
- Uploads (claude.ai only — this tool cannot remove them): `Kalakar_Startup_Plan.pdf` (twice),
  `Kalakar_Cost_Revenue_Model.pdf`, and two **superseded** ones the user may delete in claude.ai —
  `Kalakar_System_Blueprint.pdf` (revision 1.0) and `DM00_Foundations_and_Conventions_v1.4.pdf`.

**The project returns small sources inline.** `project_read` wrote DM-00 (350 KB) and DM-18
(275 KB) to a local file, but returned DM-01 (70 KB), DM-06 (110 KB) and the digest inline in the
tool result, which is not on disk. An edit script needs the file. November's answer: transcribe
it with the Write tool, render it, and diff `pdftotext` of the render against the shipped v1.0
PDF word for word — DM-01's 15,613 words matched with zero differences. Store the verified
source in `_revision_tools\sources\` so it is never transcribed twice.

The SQL and JS files for DM-01…DM-18 are **not** in the project; they are on the user's computer in
`C:\Users\swayam\OneDrive\Desktop\E-commerce Startup Strategy\Technical execution\Kalakar Detailed execution docuemnts\DM-nn\` (banner). For a revision, the HTML carries the
load-bearing DDL inline, but **a revision needs the executed file**: DM-13's, DM-15's and DM-16's
project HTML hold unexpanded `SCHEMA` markers, so their DDL is not in the HTML at all. Check the
upload for the document's `.sql`/`.js` files at the start of any revision. If they are absent, say
so at the top of your first reply and start with a document whose HTML carries its DDL inline —
never rebuild a schema from prose; that is a defect waiting to happen (§7, DM-17's drifted
uploads).

---

## 3 · AUTHORITY, IN ORDER OF PRECEDENCE

1. **System Blueprint, revision 1.2** — governs everything. If a DM document contradicts it, the DM document
   is wrong; raise it as a pending amendment, never work around it.
2. **DM-00 v2.5** — the conventions every other document instantiates (unchanged by DM-09 v1.2; v30 still said 2.4 here, one revision stale). (v6 said "v1.3" here, and
   v12 still said "v1.9" two revisions late; this file is read cold, so check this line first.)
3. **Earlier DM documents** — a revision may not contradict DM-01…DM-18.

The digest sits outside this order. It is a reading aid.

**Fix defects at the source.** If the new document needs something DM-00 doesn't allow, the fix
is a DM-00 revision shipped alongside, not a local exception. Seventy-seven amendments have been made
this way. A convention a document quietly works around is a convention that has failed.

---

## 4 · THE METHOD — follow this exactly, in this order

Arrived at by finding defects that appear only when DDL is executed and pages are looked at.

**1 · Research.** Digest first. Then the service's blueprint §10 catalogue entry, its governing
decisions, its flows, its topic and event types from §09, and its consistency classification.
Read the earlier DM documents that touch it.

**2 · State scope and decisions, then keep going in the same turn.** Write a short block naming
the tables you will specify, the section list, and every call you made under §11 — then proceed
straight to the schema. **Do not stop for approval.** This block exists so I can read what you
decided, not so you can wait.

**3 · Write the schema FIRST, and run it.** Real `CREATE TABLE` against real PostgreSQL 16 in a
clean database — or, for the four MongoDB services, real validators, indexes and roles against a
real `mongod` (§5). **Check the store in blueprint §10's posture line before writing a line**;
v6 named the wrong one. Never document DDL that has not executed.

**4 · Write behavioural tests, run to zero failures.** Every assertion proves a constraint
**refuses** something it should refuse — not that the DDL parses. 50–70 is the target; more
where the surface warrants it. Include several proving the **application role can still do its
job**: a grant matrix that refused everything would pass every refusal test you write.

Then **audit every refusal message against its stated intent.** (In MongoDB every validator
refusal reads "Document failed validation"; the audit there evaluates each named clause on its
own against a scratch copy — DM-00 §23.) The error text names the
constraint that fired; one query shows all of them. A DM-06 assertion named "an active tag
cannot carry a retirement time" was actually being caught by a different constraint — a genuine
refusal that was not testing what it claimed. Do this every time, especially when the suite goes
green on the first run.

**5 · Only then author the HTML**, around DDL that already works.

**6 · Render, then inspect.** WeasyPrint to PDF. Run the ink scan (§5). View the flagged pages
plus three or four samples — the figure page, a DDL page, a wide-table page, the closing page.
Fix everything in one pass, re-render once. Check the TOC page numbers resolved.

**7 · Verify the delivered files.** Drop the database, drop the three roles, recreate empty, run
the exact files you are about to hand over. Report the pass count.

**8 · Deliver**, then write the next handoff (§13).

**For an errata revision** the eight steps are the same, applied to the document's whole executed
file, not to the diff: step 1 reads the document's own source, its §9 errata and DM-18 §15's row
for it; step 3 re-executes the complete revised schema from empty; step 4 runs the document's
existing suite unchanged first (it must still pass — a revision that breaks an old assertion has
changed behaviour nobody asked it to), then adds one assertion per erratum that touches DDL, each
shown failing on the shipped file and passing on the revised one; the cover's version moves
(v1.0 → v1.1) and the document gains an amendment record naming each erratum and its source.

## 4a · BUDGET THE SESSION

The DM-11 session ran out of room after DM-11; DM-12 was finished in a continuation, with the
handoff written *before* starting it as insurance. Do the same. **Deliver as you go**: `SendUserFile` the four document files the moment step 7 passes, and
a DM-00 revision the moment it renders, never "everything together at the end". If the session is
going to end before the document is finished, stop and write the next handoff anyway, with the
banner still pointing at the unfinished document and §12 carrying what you learned. Batch shell
work into fewer, larger tool calls. Reuse the build helpers below rather than rewriting them.

**Build helpers that exist as of DM-11 (rewrite them in a minute from this description):**
`build.py` copies DM-09's `<style>` verbatim, replaces only the footer string and `<title>`, and
expands `<<<SQL caption … SQL>>>` blocks in a hand-written body into escaped, coloured
`<pre class="sql">` listings, printing every line over 86 characters. A second check asserts every
non-elided listing line occurs verbatim in the executed schema file. `rebuildNN.sh` drops the
database and three roles and runs the schema; `testNN.sh` rebuilds then runs the suite. The test
harness is two plpgsql functions: `t.no(id, expect, sql, role)` runs the SQL as the app role in a
subtransaction, fires deferred checks with `SET CONSTRAINTS ALL IMMEDIATE`, and passes **only if
the named constraint / `KLK.` code / SQLSTATE is what fired** — so the refusal audit is the pass
criterion, not a separate step. `t.ok(id, sql, role)` runs and rolls itself back. Fixture IDs come
from `t.u(n)` (valid hex UUIDv7 shapes), `t.ev(n)` (UUIDv7 inside the current partitions) and
`t.ref(prefix, n)`. **New in DM-12:** `build.py` also expands `<<<SCHEMA caption|first|last>>>`,
copying schema lines verbatim from the line starting `first` to the next starting `last` (pass the
schema path as a fifth argument) — listings can no longer drift from the executed file. Fixture
helpers that format SQL must render a NULL argument as `NULL`: `format('t.u(%s)', NULL)` gives
`t.u()`, and ten DM-12 assertions were answered by "function does not exist" until the harness's
exact-match rule caught it. **New in DM-13:** `t.base(name, tbl, r jsonb)` holds one valid row per
table, `t.row(name, override)` turns it into an INSERT with an explicit column list built from the
JSON keys, and a `B`-series proves every base row is accepted — so each refusal changes one field
of a row known to be valid. `t.bundle()` composes a multi-row transaction (order, boxes, plan,
earmark) as one string; plpgsql `EXECUTE` runs several statements. `t.gstin(body)` appends a real
check digit. The build also estimates every `td.k` cell's width (≈1.55 mm per character + 4.4 mm)
against its column and prints offenders before rendering; it found thirteen in DM-13.
**New in DM-14:** schema markers match on stripped lines (a marker with leading spaces silently
found nothing); the build greps for `TBD` beside `handoff`/`digest`; `t.no` takes a `postgres` role
so one string can `DELETE` as owner then `SET LOCAL ROLE` the app; races run in SQL through
`dblink` (`dblink_send_query`, poll `dblink_is_busy`, call `dblink_get_result` **twice** — the second
drains the end-of-results, or the next command fails "another command is already in progress");
`t.age()` time-travels a fixture by disabling one guard inside its own statement.
**New in DM-15 (MongoDB):** the schema is assembled from `partN_*.js` fragments and the suite from
`tN_*.js`, concatenated by the test script before every run. The harness is DM-10's: `no(id, coll,
doc, clause)` inserts as the app and passes only if the code is 121 **and** the audit (each live
clause evaluated alone on a scratch copy) finds exactly the named clause; `noUpd` computes the
post-image of an update in scratch and audits that; `dup` must name the index; `denied` must be code
13. Fixtures come from one builder per state (`asset(n, usage, state)`), so every refusal changes one
field of a document the acceptances proved valid. **After the first green run, list every clause no
assertion names** (`listCollections` → grep the test file): DM-15 found 29. `build.py` colours JS
(`'<collection>_…'` names in the keyword colour) and wraps any listing of 40 lines or fewer in a
`.keep` div, because WeasyPrint stranded a caption alone at a page foot. `/tmp/mongoup.sh` restarts
`mongod` when the container has idled it, as `pgup.sh` does for PostgreSQL.
**New in DM-16:** one `outboxFor(db, svc, topic, events, prefix, personFields)` instantiates the
outbox for two services and adds the event-fits-aggregate clause **only when there are two
aggregates** (§7). A **Z-series harness self-test** shows the checker six wrong expectations — a
refusal claimed for the wrong clause, a refusal with two causes, a refusal claimed as an
acceptance, the right duplicate with the wrong index, an allowed read claimed as denied, an
invariant claimed to name the wrong document — and passes only if each is reported as a failure,
plus two Z assertions reproducing DM-10's JSON-clone trap on purpose. `build.py` refuses the words
`handoff`, `DIGEST`, `TBD`, `TODO`, `brief` and `build order` in the body (a decision row once said
"the DM-16 brief"), and still keeps only listings of 40 lines or fewer — a 72-line listing left
its caption alone at a page foot, and raising the threshold to 56 pushed two shorter listings onto
near-empty pages, so **split a long listing into two captioned halves at a comment line instead**.
The step-7 check runs the exact delivered files from a fresh directory after dropping both
databases, users and roles, and compares their checksums with the files about to be sent.
**New in DM-12 v1.1:** `t.sole(id, expect, q, role)` finds the named rule in `pg_constraint` and
drops it, or drops the unique index of that name when there is no constraint, then reruns — so
partial unique indexes are audited too. Helpers that touch new columns are plpgsql (a `LANGUAGE sql`
body is validated at creation and would stop the file on v1.0's schema). A refusal fixture that
needs a guard out of the way runs as the owner (`role => NULL`) with `ALTER TABLE … DISABLE
TRIGGER` inside the same statement string, so the sole-cause rerun disables it again; a commit-time
check is disabled the same way when the rule under test is a CHECK the commit check would also
trip (U11).
**New in DM-18:** six databases from one file. `gen_schema.py` emits `DM-18_schema.sql` from
primitive templates with per-engine substitutions (the emitted file is the deliverable and every
listing is copied from it); each section creates its roles and database, `\connect`s, and runs as
the owner. `gen_tests.py` emits the suite: the harness template installed in each database, then
that engine's body file. **`t.no` now performs the refusal audit itself** — it drops the named
constraint (walking `conparentid` to the root, preferring the least-inherited CHECK copy, or the
root index) inside a rolled-back subtransaction, reruns the statement as the same role, and fails
on any second cause not listed in `t.second_cause`. `t.verdict_no`/`t.verdict_ok` return a verdict
without recording it, which is what the Z-series feeds to `t.z`. `t.uncovered` is a view listing
every constraint and `KLK.` code no assertion names — run after the first green run (it found two
reference-table series and a dead constraint). `t.gate1…4` are the gates as functions; Gate 4
takes its pattern as an argument so a planted defect can be shown both patterns. `build.py`
accepts `<<<SCHEMA caption|db|first|last>>>` to pick one database's section, fills the cover's
counts from the test log's `RESULT` lines (`@A_TOTAL@`), and refuses `brief` only where it means a
build instruction (a commission's "buyer brief" is blueprint vocabulary).

---

## 5 · ENVIRONMENT — set up first, foreground everything

Backgrounding an install with `&` does not survive a tool call: the process is killed and the
log comes back zero bytes, which looks like success.

```bash
pip install weasyprint --break-system-packages -q

# Remove the broken nodesource repo AND update, or apt 404s on every .deb.
rm -f /etc/apt/sources.list.d/nodesource.list
apt-get update -qq
apt-get install -y -qq postgresql-16

mkdir -p /home/claude/work/pg && chown -R postgres:postgres /home/claude/work/pg
chmod 755 /home/claude /home/claude/work
su postgres -c "/usr/lib/postgresql/16/bin/initdb -D /home/claude/work/pg -E UTF8 --locale=C"
su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D /home/claude/work/pg -l /tmp/pg.log -o '-k /tmp -p 5433' start"
```

**The container idles and stops Postgres.** Make this immediately and call it before every psql
block — it saves several wasted tool calls:

```bash
cat > /tmp/pgup.sh << 'EOF'
#!/bin/bash
su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D /home/claude/work/pg -o '-k /tmp -p 5433' status" >/dev/null 2>&1 || {
  su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D /home/claude/work/pg -l /tmp/pg.log -o '-k /tmp -p 5433' start" >/dev/null 2>&1
  sleep 3
}
EOF
chmod +x /tmp/pgup.sh
```

Also write a rebuild helper — you will re-run from empty many times, and `DROP DATABASE` cannot
run in a multi-statement `-c` block, so it is one invocation each for the database and the three
roles.

**The render check that reading cannot do.** This found a defect in DM-00 that had shipped since
1.0 and that four visual inspections missed:

```bash
pdftoppm -r 96 -png doc.pdf pages/p
python3 -c "
from PIL import Image; import glob
for f in sorted(glob.glob('pages/p-*.png')):
    im=Image.open(f).convert('L'); w,h=im.size; px=im.load()
    limit=int(w*196/210); worst=0
    for y in range(0,h,2):
        for x in range(w-1,limit,-2):
            if px[x,y]<220: worst=max(worst,x); break
    if worst>limit: print(f,'OVERFLOWS')"
```

Page 1 always trips it — the cover is full-bleed by design. Anything else is a real defect.

**MongoDB (DM-10, DM-15, DM-16 — not needed for DM-18).** No MongoDB repository is reachable from the sandbox, but the
Ubuntu archive still carries focal's MongoDB 3.6.8. Extract, don't install:

```bash
# Verified October 2026. Fetch each file separately with a timeout — never pull the
# Packages.gz indexes (universe's is slow enough to hit the 300 s tool limit), and check
# the server deb is 21,574,960 bytes: an interrupted download extracts as "lzma error".
mkdir -p /tmp/mdeb && cd /tmp/mdeb && B=http://archive.ubuntu.com/ubuntu/pool
for p in \
 "universe/m/mongodb/mongodb-server-core_3.6.9+really3.6.8+90~g8e540c0b6d-0ubuntu5.3_amd64.deb" \
 "universe/m/mongodb/mongodb-clients_3.6.9+really3.6.8+90~g8e540c0b6d-0ubuntu5.3_amd64.deb" \
 main/b/boost1.71/libboost-filesystem1.71.0_1.71.0-6ubuntu6_amd64.deb \
 main/b/boost1.71/libboost-program-options1.71.0_1.71.0-6ubuntu6_amd64.deb \
 main/b/boost1.71/libboost-iostreams1.71.0_1.71.0-6ubuntu6_amd64.deb \
 main/g/google-perftools/libgoogle-perftools4_2.7-1ubuntu2_amd64.deb \
 main/g/google-perftools/libtcmalloc-minimal4_2.7-1ubuntu2_amd64.deb \
 main/p/pcre3/libpcrecpp0v5_8.39-12ubuntu0.1_amd64.deb \
 main/p/pcre3/libpcre3_8.39-12ubuntu0.1_amd64.deb \
 main/s/snappy/libsnappy1v5_1.1.8-1build1_amd64.deb \
 main/o/openssl/libssl1.1_1.1.1f-1ubuntu2.24_amd64.deb \
 main/s/snowball/libstemmer0d_0+svn585-2_amd64.deb \
 main/y/yaml-cpp/libyaml-cpp0.6_0.6.2-4ubuntu1_amd64.deb \
 main/libu/libunwind/libunwind8_1.2.1-9ubuntu0.1_amd64.deb; do
  timeout 200 curl -sSfO "$B/$p" || echo "FAIL $p"; done
mkdir -p /opt/mongo36 && for d in *.deb; do dpkg-deb -x "$d" /opt/mongo36; done
export LD_LIBRARY_PATH=/opt/mongo36/usr/lib/x86_64-linux-gnu:/opt/mongo36/lib/x86_64-linux-gnu
ldd /opt/mongo36/usr/bin/mongod /opt/mongo36/usr/bin/mongo | grep "not found"   # expect nothing
mkdir -p /tmp/mdata
/opt/mongo36/usr/bin/mongod --dbpath /tmp/mdata --port 27018 --bind_ip 127.0.0.1 --auth --fork --logpath /tmp/mongod.log
/opt/mongo36/usr/bin/mongo --port 27018 --quiet admin --eval 'db.createUser({user:"root",pwd:"rootpw",roles:["root"]})'
```

`mongodb-clients` (the `mongo` shell) needs two libraries the server does not —
`libboost-iostreams1.71.0` and `libpcre3` — which v10's list omitted.

Create the root user once through the localhost exception, run the schema as it, and have the
schema authenticate as the migrator for everything after the bootstrap. **Stop `mongod` by the
PID in `/tmp/mdata/mongod.lock`, never with `pkill -f`** — the pattern matches the shell running
the command and kills the tool call, which returns nothing at all.

**ClickHouse (DM-17 — not needed for DM-18).** Run in October 2026: noble's
`clickhouse-{server,client,common}_18.16.1+ds-7.4build2` extracted with `dpkg-deb -x` into
`/opt/ch`; the server binary is a 1 MB stub over `libclickhouse.so.18.16.1` in `-common`, so
extract all three. Missing libraries: `libpoco*80` 1.11.0-3 (crypto, foundation, json, net,
netssl, util, xml, data, dataodbc, mongodb — from `pool/universe/p/poco`, extracted), plus
`apt-get install` of libre2-10, libboost-filesystem1.83.0, libboost-program-options1.83.0,
libcapnp-1.0.1, libcctz2, libcpuinfo0, libfarmhash0, libmetrohash1, libmysqlclient21, libpcre3,
librdkafka1, libodbc2. Run with `LD_LIBRARY_PATH=/opt/ch/usr/lib/x86_64-linux-gnu TZ=UTC`, a
minimal `config.xml` under `/tmp/ch` whose `users_config` is DM-17's `DM-17_analytics_users.xml`,
and a `/usr/local/bin/clickhouse-client` wrapper that sets the library path. **Listen on
`127.0.0.1` only**: a `<listen_host>::1</listen_host>` line makes the server exit with "Address
family not supported" in this container. The 18.16 packages and the poco libraries downloaded in
about a minute in October 2026 (DM-17 v1.1). **Never
`pkill -f clickhouse-server` from a tool call**: the pattern matches the tool's own shell and
kills it (exit 144).

`psql` cannot read files under `/home/claude` as the postgres user — copy to `/tmp` and
`chmod 644`. DejaVu Sans and DejaVu Sans Mono, `pdftoppm` and `pdftotext` are present.

---

## 6 · HOUSE STYLE — non-negotiable

**Hand-author the HTML.** No generator, no template engine. Copy the `<style>` block **verbatim**
from any existing source and change only the footer string and `<title>`. Mechanically escaping
and colouring the SQL listings is fine — that is an editor macro, not a template.

- Footer: `KALAKAR · DM-07 PROVENANCE`. **Never a version number in the footer.** In a CSS
  `content:` string write a **literal `&`** — an HTML entity renders as `&amp;` on the page.
- Cover: title, sub-paragraph, stats line (`N sections · N tables · N events published · every
  DDL block executed against PostgreSQL 16 · N behavioural assertions, all passing`), and a meta
  table with DOCUMENT / STATUS / DATE / CLASSIFICATION plus a GOVERNED BY row naming the
  specific decisions and flows.
- Contents section, then a table register listing every table with its ref, shape and section.
- Section numbers as `<div class="snum">0 7</div>` — digits space-separated.
- Figures numbered within their section: Figure 03.1. SVG is hand-written with measured
  coordinates; there is no layout engine, so check the render. `.chain` blocks are the right
  tool for a linear vocabulary; reach for SVG only where the shape is genuinely two-dimensional.
- Mono lines in `<pre class="sql">` stay **under ~86 characters**. Check programmatically before
  rendering.
- `td.k` sets `white-space: nowrap`. A long identifier in a narrow column runs off the page with
  no error. Where a cell must wrap use `<td><span class="mono">…</span></td>`.
- Watch for the stray `</p></div>` when closing a `rulebox` — it is a `div`, not a `p` — and for
  the orphan `</span>` variant, which caused the DM-00 defect above.
- Every entity follows DM-00 §03's eleven blocks. Blocks 7, 8 and 11 may be "None" with a
  half-line reason; the other eight always carry content.
- State machines appear twice: a diagram and a full matrix in DM-00 §25's fixed column order —
  From state | Event | Guard | To state | Emits | Reason. Guard written `—` where unconditional,
  never blank.

**Tone.** Explain *why*, not just *what*. Every non-obvious constraint gets a sentence on the
failure it prevents. Rejected alternatives get named and the rejection reasoned. Name the number
of assertions that verified each claim, as the earlier documents do. Length follows content —
never compress to fit an imagined page budget, never pad. Documents have run 15–38 pages.

---

## 7 · WHAT VALIDATION HAS ALREADY CAUGHT

Read these. Several will bite again. The digest's §18 has the short form.

**v33 · A unique index that holds a clock cannot see a retry — and a fixture that repeats the
clock hides it.** DM-08's `tracking_event_no_double_append` included `recorded_at`, which is both
the partition key and `DEFAULT clock_timestamp()`; a redelivered callback three seconds later was a
second row. K12 "proved" the index by inserting the duplicate with K01's exact `recorded_at`, which
no redelivery ever has. Ten documents had carried §8's "name the widening" off this table. **Before
believing a dedup index, insert the duplicate the way production would — a new instant, the app
role, every trigger live.** DM-00 2.2's rule (no clock in a Shape B key) reaches unique indexes too.

**v33 · The `</div>` cut bit again.** Replacing DM-08's "partition key widens" box, `d.cut(start,
'</div>')` stopped at the box title's closing tag and left its body as loose prose beside the new
rulebox (seen on the page image). Cut to the next block's heading. §7's v21 lesson, repeated.

**v33 · Delete only after the checksum compare.** DM-04's v1.1 folder was removed in the same
command that printed the laptop's md5s, before comparing them; they matched, but the order was
wrong. DM-08's was compared first.

**v31 · A horizon grep cannot see a hand-typed month.** v30 told the session to grep every
schema for `unnest(ARRAY['20`, `generate_series` and `'2027-0` before any revision. Every hit was
fine. Executing every schema and reading `pg_inherits` found five append-only families whose months
were literal `FOR VALUES FROM ('2026-08-31 …') TO (…)` lines ending September or October 2026 —
payments, stock, logins, detokenisation and courier scans, every one already past. DM-00 §24
delegates months to "a scheduled job" no document specifies, so each shipped file worked only until
its last typed month. **Ask the catalogue, not the text: `horizon.sh` builds every schema and prints
each range family's last bound.** And give each family one function that makes a month completely,
so the job is that function on a timer.

**v31 · PostgreSQL fires every BEFORE ROW trigger before it consults a unique key, ON CONFLICT
included.** With DM-09's ledger keyed by its ID, a retried receipt — right ID, right instant, `ON
CONFLICT (stock_movement_id) DO NOTHING` — was refused by `KLK.LOT_ALREADY_RECEIVED`: the receipt
guard saw the first copy's receipt. The commitment guard does the same to a retried commit. A key
makes a retry idempotent only if every guard **declines a row whose ID is already posted** and lets
the key answer (DM-07's decline, in a trigger). Then the sole-cause audit showed why it matters: with
the key dropped, a retried receipt is still refused by the lot's own CHECK, but a retried commitment
is accepted — a double hold. For some movements the key is the only guard.

**v31 · A unique violation on a partitioned table names the partition's key.** The retry is refused
by `stock_movement_2026_11_pk`, not `stock_movement_pk` (DM-00 §11's rule: the error names the
relation the row landed in). The first S03 expected the parent's name and failed. A retry handler
must match prefix and suffix; so must an assertion.

**v31 · A month made by the job belonged to whoever ran the job.** The first month function created
its partition as the caller; S18 ran it as the superuser, and `stock_movement_2028_01` was owned by
`postgres` — a login role, the thing Gate 2 forbids — and its owner could not even reach it (S20
failed "permission denied", not on the guard). The function now sets `OWNER TO kalakar_hub_owner`
itself, and S23 holds Gates 2 and 3 to every month; a planted copy without the line turns S20 and
S23 red. **A DDL function the job calls must not depend on who the job runs as.**

**v31 · Renaming a foreign key on a partitioned parent does not rename its clones.** DM-09's
migration renamed `stock_movement_packing_fk_next` back to `stock_movement_packing_fk` on the parent;
all eighteen months kept `_next`. Found by V09, which compares the migrated catalogue with a fresh
build row for row (664 rows) — the first run's only difference. DM-00 §11's third naming case, met
in a rename. **Prove a migration by comparing its result with a fresh build, not by reading it.**

**v31 · A NOT VALID CHECK exempts only the rows that exist when it is added.** DM-00 2.5 says the
instant's rule is added NOT VALID so history is not rewritten. Added at the expand, it would refuse
the backfill's history (each INSERT is a new row). It goes in after the backfill — and the dual-write
must already be producing conforming rows, which is why the application's one change (mint the ID
first, write its millisecond as the instant) ships before the expand, where v1.1 accepts it.

**v31 · The old harness passed fourteen refusals on a missing partition.** Run unchanged on v1.2,
DM-09's suite gave 124 and 26 — and fourteen of the 124 were refusals answered by "no partition of
relation found for row", because the fixtures' `01920000-…` IDs are UUIDv7s of September 2024 and
`refuses` counts any refusal. DM-08's invalid-UUID story with a *valid* UUID. The departure re-mints
each movement ID at its own row's instant **by position** (the same literal is a bin, a lot and a
movement in different statements — a global replace would have re-keyed a bin); the 99 refusal
messages are then byte-identical between 1.1 and 1.2, which is the proof the departure changed
nothing else.

**v31 · A listing check by set membership passed listings that had changed.** `listcheck.py` asks
whether every listing line occurs in the schema. Two guard listings lost their contiguity when a
decline line was inserted mid-body, and still passed. The check is now "the listing is a contiguous
run of the file". It also found three DM-09 listings (intake, dispatch, exception queue) that have
dropped constraint lines with no ellipsis since 1.0 — inherited, recorded here, not changed in 1.2;
run the contiguity check on every document at its next revision.

**v31 · `'\n'` in a standard SQL string is a backslash and an n.** The migration's regexp_replace
inserted a literal `\n` into three function bodies and the next statement failed to parse. Use
`chr(10)` (or `E''`).

**v31 · v30's §3 still said DM-00 v2.4** one revision after 2.5 shipped — rule 8 of §13, missed
again. Corrected.

**v30 · The document that raised the errata had the defect it found in others.** DM-18 raised
the DM-07/DM-11/DM-12 month-factory lesson and was never revised, so its own seven factories
still stopped at January 2027 — six identical `unnest(ARRAY[... '2027-01-01'])` lines, every one a
total outage from 1 February 2027 (no promise, so no order). Its suite passed 454 of 454 on the
day. **The source of an errata list is not exempt from it; grep the horizon of every schema at
every revision, and assert the last month exists (DM-18 E01–E03).**

**v30 · Never remove `postmaster.pid` from a running server.** After a "could not start server"
that had in fact started it, deleting the pid file to "retry" made PostgreSQL shut itself down a
minute later ("data directory lock file is invalid") and every later psql failed. Use
`pg_ctl -w start` and believe `select 1`, not the start message.

**v30 · ClickHouse 18.16, two more floors.** `if(c, NULL, a / b)` evaluates both branches, so the
guarded divide still divides by zero — floor the divisor with `greatest(b, 1)` inside the guard.
`toString()` of a `Nullable(Enum8)` on a null row reads the stored 0 and fails ("Unexpected value
0") — compare the enum to a string literal directly. An unknown enum element on insert is code
**49**, not 36. `quantileExact(0.5)` of two values returns the upper one; `quantile()` interpolates
and is exact below its 8,192-row reservoir.

**v30 · A fixture that writes a changed type is one departure, not twenty-two.** DM-12's old suite
failed 22 of 235 on v1.2, every one from the fixture's `t.ref('comm', …)` text meeting a `uuid`
column. One departure (the fixture line) plus the three assertions whose *input* was the old form;
the Z-audit probes keep their meaning by moving to a well-formed UUID that fails only the v7 rule.

**v30 · Deletion in the connected folder can be refused even after the user grants it.** Move the
superseded files to a `_to_delete\` beside them and tell the user; never work around the refusal.

**v30 · A rename of a constraint in a listing re-cuts every listing that shows it.** DM-12's full
allocation DDL and the rules listing both carried the changed line; `revise12.py` now re-cuts any
listing whose lines are not all in the new schema, asserting each was a contiguous cut of the old.

**A parent-only or partition-only statement trigger protects nothing in the other direction.**
With all sixteen partition guards in place, `UPDATE app.token_mapping SET ciphertext = …` run as
the owner **changed the row and raised nothing**. A family of 16 partitions needs **17** guards.
Gate 3 asserts the whole family and tests `tgenabled = 'A'`.

**An `UPDATE` matching zero rows raises nothing.** DM-02's SUPER_ADMIN floor counter could not be
seeded (its own CHECK forbade zero), so the row never existed and the trigger's `UPDATE` did
nothing. The invariant blueprint §13 calls "enforced" was inert, and every happy-path test passed.

**`INSERT … ON CONFLICT DO UPDATE` validates the proposed insert tuple against CHECK before
resolving the conflict.** So the obvious fix above fails on a delta of −1, on a row that would
never have existed. Increments upsert; decrements update and assert `ROW_COUNT > 0`.

**A deferred constraint trigger cannot be caught by try/catch around the INSERT.**
`DEFERRABLE INITIALLY DEFERRED` fires at the outermost COMMIT, after any plpgsql handler has
returned. Test at transaction level.

**A unique index on a partitioned table must contain the partition key.** When it cannot, ask
whether the constraint belongs in another service before working around it.

**Use explicit column lists in every test INSERT.** Nine DM-05 failures traced to one positional
insert on a 19-column table. They look like schema defects and are not.

**Invalid UUID literals silently answer your refusal tests.** DM-08's first full run showed 122
of 122 assertions passing. The refusal audit showed that **76 of them were answered by `invalid
input syntax for type uuid`** — I had written fixtures containing `g`, `h`, `j`, `k`, `m`, `p`,
`q`, `r`, `s`, `t`, `v`, `w`, none of which are hex. The rows never reached a constraint. The
suite was green and proved almost nothing. **Generate UUID fixtures programmatically, or grep
your own file for non-hex characters before trusting a single refusal.**

**A biconditional over three nullable columns passes a two-thirds-complete row.** DM-08 wrote
`(status='open') = (reason IS NULL AND resolved_by IS NULL AND resolved_at IS NULL)`. A row with
a resolver and a time but **no reason** makes the right side false; its status is not open, so
the left side is false too; false = false, and the row is accepted. This was the only genuine
schema defect in that suite and it was found by an assertion, not by reading. **Two
one-directional constraints, never one biconditional, whenever more than one column is
involved.**

**A derived counter with a second write path is not derived.** DM-09 declared `supply_lot.
remaining_qty` and `supply_item.on_hand_qty` maintained from the movement ledger — and let a lot
be created with stock already in it. Every constraint passed, every refusal test passed, and the
item's total sat at zero while its lots held 950 units. **The assertion that caught it was an
acceptance, not a refusal**: a check that after an adjustment of −4 both numbers read the same.
Declaring a column derived is a claim about *every* write path, and the ones that break it look
like setup rather than like transactions — fixtures, seeds, backfills, imports. Write at least
one acceptance test that reads a derived value after a sequence of operations.

**Running a suite twice against a dirty database gives false audit readings.** Two DM-08
assertions appeared to pass for the wrong reason; they did not — I had run the file twice and
was reading the second run's audit against the first run's expectations. **Rebuild the database
before every audit read.** The suites are not idempotent and do not need to be.

**A BEFORE ROW trigger fires before every CHECK on its table**, so a validating trigger can
shadow the CHECKs beside it completely and their assertions are answered by the trigger. DM-08
and DM-09 both hit this. Two consequences. First, in the audit, a refusal naming a trigger where
you expected a constraint is a test that proves nothing about the constraint. Second, **the fix
is usually the fixture, not the schema** — point the test at a row where the trigger's
precondition does not hold. DM-09's receipt-shape CHECKs needed a lot that had not been received
yet; three tests were rewritten, not three constraints.

**`NEW` and `OLD` are unassigned on the wrong `TG_OP`, and referencing them raises inside
plpgsql** rather than evaluating to null. `COALESCE(NEW.x, OLD.x)` does not work in a trigger
handling INSERT, UPDATE and DELETE. Branch on `TG_OP` first, then read.

**A `UNIQUE` on a hash-partitioned parent, and a foreign key *referencing* a partitioned table,
both produce PostgreSQL-chosen constraint names** — the second as one constraint per referenced
partition. Revision 1.3's correction covered neither, and neither does the correction most
people write. Both were found by Gate 4, which checks the outcome rather than the loop. See
DM-00 §11 for the general block.

**Measure mono line lengths with HTML entities unescaped.** `&lt;&gt;` counts as eight
characters and renders as two, so a builder that measures the escaped string reports overflows
that do not exist and — worse — can hide ones that do.

**`MATCH SIMPLE` — the default — skips a composite FK entirely if any column is null.** That is
what makes it usable for optional membership, and it is also the hole. Any composite FK with a
nullable column needs a CHECK beside it.

**A test can pass for the wrong reason.** See §4 step 4. DM-07's first run had **eighteen** of
them, which is what the audit is for. Three were real defects, below.

**Two constraints that refuse the same input are one constraint and one dead message.** DM-07's
`crockford_check_ok` returned `false` for malformed input, which reads as obviously correct. It
meant the checksum answered every shape error — eleven characters, a letter `O`, lowercase — so
the format CHECK beside it never fired once and its error message was unreachable from any
input. Seven assertions claimed to test the format and were all being answered by the checksum.
All seven passed. The fix is to make the narrower constraint **decline questions that are not
its own**: return `true` for shapes it does not recognise, and let the format CHECK answer.

**A `BEFORE ROW` trigger fires before every CHECK on its table.** PostgreSQL evaluates
`BEFORE … FOR EACH ROW` triggers before CHECK constraints, so a validating trigger shadows them
completely. Four of DM-07's CHECKs could not fire while its append guard was enabled — and they
are exactly the layer that has to survive the trigger being disabled, which is a real DDL
statement a migration can contain. Assertions aimed at those CHECKs were being answered by the
trigger. Prove such CHECKs with the trigger **disabled**, which is the only state in which their
intent is observable, then assert the trigger is `ENABLE ALWAYS` again before moving on.

**Naming a constraint on a partitioned parent does not name the partition's index.** DM-00 §04
forbids generated constraint names and cites `provenance_event_p14_piece_id_chain_seq_key` as
the example — and DM-00 §11's own Shape A produces precisely that string, because PostgreSQL
creates the partition-level index itself and *that* is the name in the error. Every table in
§11's register carried it. `ALTER INDEX … RENAME` renames the index-backed constraint with it,
so the fix is a loop in the same migration as the factory; partial unique indexes are declared
`ON ONLY` the parent and attached per partition. **A retry handler matching on a constraint name
must therefore match a prefix and a suffix, not a literal** — otherwise it silently stops
retrying. Corrected in DM-00 revision 1.3.

**A document can disagree with itself on one page.** DM-00 v1.2's cover stats line read
"Revision 1.2" while the meta table's STATUS field still read "revision 1.1", where it had sat
since 1.2 shipped. Found by reading the cover while writing the amendment record. Check the two
together at every reissue.

**A test helper that copies fixtures through JSON turns every integer into a double.** DM-10's
first full run: 151 of 164 passing, and the per-clause audit showed twelve failures with one
cause. `with_()` cloned a fixture via `JSON.parse(JSON.stringify(…))`, so `NumberInt(1)` became
the double `1`, and every refusal built from a copy was answered by `listing_shape`'s
`bsonType: 'int'` on `version` — not by the clause the test named. **Eleven of the twelve
expected a validator refusal and got one, so a code-only check would have passed them.** The fix
was a type-preserving clone. It is DM-08's invalid-UUID story in a different store: a fixture
defect that makes every refusal look correct.

**In MongoDB, a clause that checks membership also fires when the value is missing.** `$in` of a
missing field is false, so `checklist_from_inputs` refused a merge that had no checklist choice at
all — alongside `merge_names_inputs`, which was the right answer. Two refusals, one cause, and the
second message is noise at three in the morning. Same fix as DM-07's checksum: the narrow clause
declines (`MISSING(field)` short-circuits it). And **`$size` on a missing field raises rather than
returning false**, so every array measure goes through an `$isArray` guard; an erroring validator is
not a refusing one, and the audit cannot attribute it.

**The store in the build order was wrong.** v6 said SVC-05 was PostgreSQL. Blueprint §10's posture
line, DM-00 §10's inventory and DM-00 §23's own example validator all said MongoDB. Found in the
first ten minutes by doing what §12 told me to — check the posture line — and the whole method had
to be re-expressed for a store with no CHECK, no trigger, no FK and generic error text.

**DM-00 §23's example validator claimed an absence it did not enforce.** "No quantity field exists
here, by rule" sat above `additionalProperties: true`. Found by building the real collection;
corrected in DM-00 1.5, and gate M5 now walks every live validator for an open object.

**MongoDB has no `en_IN` collation.** The server refuses the locale outright and suggests `en`.
DM-00 §10's register named `en-IN-x-icu`, which is fine for PostgreSQL and fails at
`createIndexes` in a document database. Found by executing the index.

**Nowrap cells can overflow *into the next column*, which the ink scan cannot see.** DM-10's
events table ran `ListingUnpublished` under its neighbour and a consumer-group name under the
next cell; DM-00 had carried `logistics.rate_card.<courier>` under its Owner column since 1.4.
Rightmost-ink measurement only catches overflow past the margin. Look at every table page, or
estimate mono width (~1.55 mm per character at 7.3 pt, plus 4.4 mm padding) against each
column programmatically. A header word can wrap mid-token too (`AGGREGAT E`, `RE Q`).

**A CHECK that evaluates to NULL passes.** DM-12's `return_request_decision_is_reasoned` required
`length(btrim(decision_reasoning)) > 0`; with no reasoning at all the expression is NULL, so an
approval with no reason was accepted — F-14's "decisions logged with reasoning" was decorative.
Found by the suite on its first run. Test `IS NOT NULL` before measuring anything.

**No service publishes the courier's delivery.** DM-08 says the consignment publishes no event and
that SVC-09 composes the timeline from the batch topic — but that topic is village-leg only. The
delivery scan that drives `OrderDelivered` (revenue, payout clock, provenance) reached nobody.
DM-12 takes the implementable reading — `ConsignmentStatusChanged` on the batch topic, keyed by
`shipment_` — and raised amendment 25. **When a money trigger depends on an upstream fact, find
the event that carries it, by name, in the upstream document.**

**DM-08 contradicted itself, and the DDL won.** Its prose says a re-ship is a second consignment
for the same shipment; its executed DDL makes `consignment_shipment_uq` unique on `shipment_id`.
The executed artefact governs; the prose is the erratum.

**The document cited the handoff again** ("Handoff's instruction was…"), one session after DM-11's
§7 entry warned about it. The grep before rendering caught it. Keep the grep in the build script.



**DM-00 §15's dedup table did not deduplicate, and every PostgreSQL service shipped it.** The
primitive was `PARTITION BY RANGE (processed_at)` with primary key `(processed_at,
consumer_group, event_id)` — the partition key has to be in the key — and `processed_at` defaulted
to `clock_timestamp()`. A redelivery therefore always carried a new key, never conflicted, and
`ON CONFLICT DO NOTHING` inserted a second row and reported success. Ten documents and four DM-00
revisions read it as correct; DM-11 ran the consumer transaction twice and counted two rows. It is
§7's own partition-key trap, firing on the primitive that was supposed to be the real guarantee
behind DM-08's widened index. Fixed in DM-00 1.6 by partitioning on the UUIDv7 `event_id`.
**Execute every primitive you instantiate, twice if it claims idempotency.**

**DM-00's examples broke DM-00's rules.** §25's `RESV.ABANDONED_2H` failed §04's reason-code regex
(the digit) and was found only when DM-11's seed insert was refused by its own format CHECK; §16's
worked envelope put `confirmed_quantity: 1` on an event about a unique piece, which D-05 forbids.
Examples are what later documents copy. Run them through the conventions they illustrate.

**PostgreSQL evaluates a row's CHECK constraints alphabetically by name** — after every BEFORE ROW
trigger, and with RI cascades (`RI_ConstraintTrigger_a_…`) before RI checks (`…_c_…`). Before
DM-11's first run, tracing each refusal fixture against that order found six that would have
passed or failed for the wrong reason: a refusal row with a second invalid column whose CHECK
sorts earlier, a guard that answers before the CHECK it was aimed at. **A refusal fixture must make
every other clause true**, and a CHECK shadowed by a guard is proved with the guard disabled.

**Events keyed by one aggregate, mirrored per another, have no order.** DM-06 relied on "the
partition key is the piece's display ID" for availability events, which are keyed by the
reservation because one `PiecesReserved` names several pieces. One piece's expiry under
reservation X and its new hold under Y travel on different partitions. "Only increases" cannot
resolve it; a gapless per-piece sequence can (apply at +1, skip below, hold above). Look for this
wherever a consumer mirrors per-entity state from events keyed by a different aggregate —
**DM-12's timeline and shipment state will meet it.**

**A gate's pattern produced a false positive.** DM-11's count gate flagged
`late_capture.unavailable_piece_id` because `available` matches inside `unavailable`. Anchor name
patterns at word boundaries, and prove each gate both ways: it names a planted offender, and it
passes the real schema.

**A superuser reset invalidated a concurrency test and looked like a schema failure.** Resetting
between two race rounds with `session_replication_role = replica` disabled foreign keys, deleted
a row a reservation still referenced, and made the second round fail on a duplicate ID rather than
on the race. Reset by rebuilding, never by bypassing; and suspect the harness first when a
proven constraint appears to let something through.

**The document cited the handoff, and the blueprint from memory.** Two DM-11 passages said
"(handoff §7)"; two blueprint citations were the wrong section (§26 and §21 for what are §20 and
§24). Grep the body for `handoff` and `digest` before rendering, and look up every blueprint
section number — the blueprint's section headers are two-digit lines in its text extraction.

**Looking at pages does not find everything.** Ten DM-00 cells read `<td class="k">x</span> —
prose…`, so the cell inherited `nowrap` and its prose ran off page 7 in every build since 1.0.
Measuring rightmost ink found it immediately.

**The build order itself was wrong, again.** v9 told DM-13 to use "DM-00 §06's `quote_` prefix and
its PO prefix". `po_` is Payout (DM-03). A purchase order taken as `po_` would have put two entities
behind one prefix — the defect §06 says makes a log line ambiguous with nothing objecting. Found by
reading the registry row rather than the instruction. **Check every identifier the build order names
against its source.**

**The first consumer of an upstream entity in a new role finds the role does not exist — three
times in one document.** DM-11's reservation is held only by a cart (`holder_cart_id NOT NULL`, three
origins); a corporate commitment has no cart. Blueprint §09's corporate topic has no delivery event,
so nothing would start a corporate maker's payout clock — DM-12's lesson, one service later. And
DM-04's B2B invoice register has a GSTIN column and no PO reference, though §15 names both. None of
these was visible from the upstream document's prose; each was found by reading its DDL for the
column the new role needs. **Before designing, list every upstream column and event the new flow
writes or waits for, and find each by name.**

**Mid-token breaks survive a width estimate.** DM-13's order matrix broke `advance_received` as
`advance_receive d` in a 29 mm column that the estimator had not flagged, because the cell was
proportional text, not `td.k`. Found only by looking at the page at 110 dpi. Widen state columns
to the longest state name; look at every matrix.

**Gate 4 failed on a name I chose.** DM-14's `kill_switch_key` — `<table>_<meaning>`, hand-written,
exactly per §04 — ends in `_key`, which Gate 4 reserves for PostgreSQL's generated names. Caught on
the first build because the gate ran on the first build. **The suffix rule binds chosen names too;
run Gate 4 before writing tests, not before shipping.**

**A fixture ID read from the clock reproduced DM-00 §15's 1.5 defect.** DM-14's `t.ev(n)` built a
UUIDv7 from `clock_timestamp()`, so `t.ev(1)` called twice was two events; the dedup acceptance
counted two rows and the duplicate-key refusal was "accepted". Ten documents read §15 as correct for
the same reason. The schema was right; **fixture IDs must be deterministic** — DM-14 pins them to the
current month's first IST midnight.

**Widened columns still broke tokens.** DM-14's six-column redemption matrix broke `PaymentCaptur ed`,
`RedemptionConfirme d` and `REDEEM.PAYMENT_FAIL ED` through three rounds of widening, because six
columns of long tokens do not fit 180 mm. The fix was DM-13's precedent: the Reason column carries
the namespace (`REDEEM.`) and a sentence under the matrix names each row's code. **Look at every
matrix at 90 dpi; the estimator only measures `td.k`.**

**Blueprint section numbers from memory were wrong again.** Flags are §21, the checkout canary §20;
DM-14 had §19 for both. Found by mapping each cited line to the two-digit header above it in the text
extraction — do that for every citation, every document.

**A consumer list read as fact with no source.** DM-14's events table named SVC-06 as a consumer of
`CouponPublished`; blueprint §09 names no consumers for that topic. It would have become an
obligation DM-15 inherited. **Every consumer in an events table needs a source or the word "BFF".**

**A partition family padded the table count.** DM-14's register first listed `processed_event_*` as
a sixteenth table. No earlier document counted partitions. Fifteen.

**MongoDB 3.6 refused an index the design needed.** DM-15's review queue and pipeline backlog were
both `{ received_at: 1 }`, partial on different states. The server refused the second with
`IndexOptionsConflict` — two indexes may share a key with different collations (DM-10 relies on it)
but not with different partial filters. The backlog index now leads with `state`. Found by executing
the schema; recorded in DM-00 2.0 §23.

**The shell read an int32 back as a double.** A test copied `vault_consent_seq` from one document
into another through the legacy shell, which returns an int32 as a plain number and writes it back as
a double; the approval was refused by `asset_shape`'s `bsonType: 'int'`. It is DM-10's JSON-clone
defect by another road. Retype every value copied out of the database (`NumberInt(x)`).

**A green suite still had 29 clauses nobody tested.** DM-15's first full run passed 250 of 250. A
coverage check — every clause name must appear as some assertion's expected answer — found 29 that
did not, all on hygiene. Writing them found a real one-job defect: the per-usage `asset_usage_kind`
refused every unknown medium alongside `asset_kind_vocabulary`, so the vocabulary clause could never
be the only refusal; and once it was made to decline, `subject_kind` turned out to have **no**
vocabulary clause at all — an unknown subject would have been accepted. **Run the coverage check
after the first green run, every MongoDB document.**

**Tracing fixtures before the first run found two dead clauses.** `asset_sanitised_onward_has_master`
also demanded the sanitisation evidence `asset_master_has_sanitisation` exists to demand, so the
latter could never fire alone; and "internal assets are rejected only at intake" was implied by two
other clauses. Neither would have failed a test — each would have made one assertion pass on two
refusals and the audit would have failed it. The audit caught nothing because the trace came first.

**The build order was wrong twice more.** v11 said blueprint §24 names Testcontainers for OpenSearch;
§24's integration list names PostgreSQL, MongoDB, Redis and Kafka only (amendment 33). And it
suggested `kalakar.foundation.media.v1`; DM-01, the other foundation service with a topic, already
publishes on `kalakar.platform.privacy.v1`, so DM-15 used `kalakar.platform.media.v1`. **Read the
precedent, not the instruction.**

**An unexecutable store, specified honestly.** OpenSearch could not run (no binaries on the GitHub
release, `artifacts.opensearch.org` 403, source build needs Maven Central). Rather than claim
anything, DM-15 gated the template JSON in the shell's JS engine — strict at every level, no
count/price/coordinate, no identifying field in the search log, artisan fields only DM-05's
consented three, every analyzer resolvable, every topic real — and **showed each gate a planted
defect**. Thirty-two assertions, none of which is OpenSearch accepting anything, and the cover says so.

**Three earlier documents named the wrong owner for media.** DM-09 types `photo_asset_ref` as `text`
and attributes it to SVC-15; DM-01 §01 says media is "SVC-14's problem"; neither was visible until a
grep for `asset`, `photo` and `media` across every source. The grep, not a summary, found all ten
forward references DM-15 settled.

**MongoDB 3.6 refused a partial index the design needed, again.** DM-16's agent queue wanted
"open and not yet answered" — `{ first_responded_at: { $exists: false } }` in a partial filter.
3.6 refuses `$exists: false` there ("unsupported expression in partial index"). The index now
covers the wider set (`state: 'open'`) and the query adds the condition. Found on the first build;
DM-00 2.1 §23 records it as a trap.

**DM-00 had described a form the server refuses since 1.5.** §23 said invariant pipelines are
"stored as documents in a reference collection". DM-16's first seed of twenty invariants failed:
a stored document may not carry a `$`-prefixed key, and every pipeline is made of them. DM-10 had
always stored `pipeline_json`, the JSON text — so the precedent was right and the convention was
wrong for five revisions, unnoticed because nobody had instantiated it from the convention's words
rather than the precedent's code. **When the convention and the precedent disagree, execute both.**

**A clause no input could fail.** DM-00 §23's outbox primitive includes "an event is keyed by its
own aggregate's prefix". Notification's outbox has one aggregate, so every key that passes the
key-format clause also passes this one: it can never be the only refusal, and the coverage check
could never name it. Found by tracing fixtures before the first run (DM-15's lesson, repeated).
The clause is now instantiated only where there are two aggregates (Support's, P21).

**A phone number passed as an amount.** A notification's parameters are typed slots — display ID,
digits, date, reason code — so no free text reaches a template. The first shape accepted
`{ amount_minor: '9876543210' }`: a ten-digit phone is digits. Two naming clauses closed it —
`*_minor` must be digits, `*_date` must be a date, and every other name must not look like either —
and N61/N62 plant the wrong kind in each slot. **A typed slot is only typed if the type is tied to
the name.**

**A planted defect was refused by the guarantee it wasn't testing.** To prove
`inv_escalated_was_not_delivered` could fail, the suite planted a delivered SMS attempt on an
escalated notification. The unique `send_key` index refused it — same notification, channel and
template version as the failed attempt — before the invariant could see it. The plant now uses
template version 2. That is the key doing its job; **a plant must route around every guarantee
except the one under test, or it proves the wrong thing.**

**"Verbatim" includes the names.** DM-16's first outbox indexes were correct in shape and named
`outbox_by_status` and so on; DM-00 §23's primitive names them `outbox_sweep`,
`outbox_one_event_per_version`, `outbox_purge_sent_after_seven_days`, and `processed_event_once`,
`processed_event_expiry_thirty_days`. Found comparing listings against DM-00 line by line.

**The build order was wrong again, in the other direction.** v12 §12a said "blueprint §09 has no
notification topic" and told DM-16 to decide whether to publish at all. §09's topic map lists
`kalakar.platform.notification.v1` (NotificationQueued · NotificationSent · NotificationFailed)
and `kalakar.platform.support.v1` (TicketOpened · TicketEscalated · SlaBreached · CsatRecorded).
DM-16 publishes both, as §09 names them, and adds two help-article events (amendment 34).
**Grep the blueprint's topic map before believing any instruction about topics.**

**Three upstream consumer lists named a duty that does not exist.** DM-08 (`DiscrepancyRaised`),
DM-09 (`StockAdjusted`) and DM-12 (`ReturnRequested`) list SVC-17 as a consumer. Each would copy
state DM-00 §12 says to compose, or is an Audit concern; DM-16 declines all three and records
each as an erratum on its source. DM-15's `AssetRejected` is declined too: the uploader is holding
the client that already says so.

**The vault grants were missing for the service that sends.** DM-01 §06 gives SVC-15 only
`ip_address`, issue-only — which nothing in DM-16 uses — and no detokenise grant for `phone` or
`email`, without which no message can be sent. Not worked around: an erratum on DM-01, and DM-16
open item 5.

**Layout: two failures the estimator cannot see.** A 72-line listing left its caption alone at a
page foot (fixed by splitting it, §4a). A six-column ticket matrix broke `awaiting_customer` and
four reason codes mid-token through two rounds of widening; the reason cells now carry footnote
letters `(a)`–`(d)` and a sentence under the matrix lists each `SUPPORT.` code — DM-13 and DM-14's
precedent, needed a third time. And a three-column invariants table broke `delivery_rule_version`
in a 31 mm column — found only by a text-layer scan joining each line's last token to the next
line's first and checking the join against identifiers in the source. **Run that scan on every
render; it found what three visual passes missed.**

**DM-00's own worked example could not see a redelivery.** §11 had carried `audit_record` since
1.0 as `PARTITION BY RANGE (recorded_at)` with `recorded_at DEFAULT clock_timestamp()` and key
`(recorded_at, audit_id)`. A Kafka redelivery is inserted a moment later, so its key differs and
nothing conflicts — the second copy is a valid row and a false fact, and its leaf joins the day's
root. It is §15's revision-1.5 `processed_event` defect, in the register's own example, found by
asking what the unique key of a Shape B table can contain. **Partition append-only facts by a key
the producer mints (a UUIDv7), and hold the timestamp to the ID's own millisecond.** DM-00 2.2.

**The event every service must write, no service could.** Blueprint §09: each service writes its
own `AuditRecorded` onto `kalakar.platform.audit.v1`. Twelve documents had closed their outbox to
their own topic — DM-01's reason is good — and none made the exception. The thirteenth, DM-08,
had instantiated §15's outbox verbatim, and §15's form had no topic rule at all, so Logistics
could write anything onto any topic. **A rule every document adds locally belongs in the
primitive** — DM-00 2.2 §15 now carries it, with the one exception. DM-04, DM-05 and DM-11's
topic rules were not found by search; DM-18's catalogue should settle all three.

**DM-00's worked display ID did not encode its key.** `piece_01J8BT9A62Y33FW0MFWTX1M0SM` in §06,
§16 and §17 is not the Crockford base32 of the UUID printed above it; the SQL encoder and an
independent Python one both give `piece_01J4QMS2HHFHH9Y11BFSEHMR1K`. And §16's envelope used
ten-character actor IDs that DM-17's actor format refuses. Examples are held to the rules they
illustrate. Also: twenty-six base-32 characters carry 130 bits, so **a display ID's first
character is 0–7**; a regex `{26}` admits keys that decode to nothing.

**`uuidv7_floor` rounds.** `(epoch × 1000)::bigint` rounds half up. Harmless at the midnight
bounds it was written for; wrong for anything that needs an ID's own millisecond, which DM-17
reads with `uuidv7_ms` and compares to `floor()`. Noted in DM-00 2.2 §15.

**`ALTER DEFAULT PRIVILEGES … IN SCHEMA … REVOKE` cannot remove a global default.** DM-17's
bootstrap "revoked" EXECUTE on the schema's functions from PUBLIC; X14 found the application role
could still call `dispose_partition`. A per-schema default can only add to the global one. And
the blanket fix is wrong too: a CHECK or generated column calls its functions **as the inserting
role**, so revoking EXECUTE broadly breaks every insert. Revoke the DDL-bearing functions by name.

**An encoder inside a CHECK must be total.** `canon_map` called `jsonb_each_text` on whatever it
was given; a diff that was an array raised 22023 from inside `audit_record_leaf_is_honest` before
the shape rule could name itself (C34). A function a constraint calls must return something for
every input, so that the rule whose question it is answers.

**The refusal audit belongs in the harness.** DM-17's `t.no` reruns every refusal by a named
constraint with that constraint dropped and requires acceptance. On its first run it found two
assertions with a second cause (C05 claimed `create` with a diff present; C36's bad key sat on
both sides of an update), two whose fixture also failed a foreign key (K13, K14), and one with a
genuine second line of defence (D16: with the CHECK gone, the seal's own audit row lands in the
day it just sealed and is refused). 87 of 89 are sole causes; the two that are not are documented.

**Expectations computed, not counted.** The disposal test expected three kept leaves and found
six: the late-commit fixture's rows were last month's actions recorded yesterday, so they lived in
the dropped partition and their day lay outside it. The schema was right and the hand count wrong;
the test now snapshots the partition before the drop and checks against that.

**The uploaded files had drifted from the document.** The analytics schema and the body files
were an iteration older than the project's rendered HTML (a replacing watermark the document says
was rejected; a summing posture table it says doubles). Rebuilt from the latest render, with
every listing regenerated from the executed file by the build's `SCHEMA` markers. **Take the
project's newest render as the text, and the executed file as every listing.**

**ClickHouse 18.16 floors.** No SQL grants, no CHECK, no settings constraints; a materialized view
writes with its **caller's** rights, so the ingest user must reach the facts database; an omitted
JSON field becomes its type's default; a block is pushed to views one after another and is not
undone in the first when the second fails (F04). `--multiquery` reads a `VALUES` list only to the
end of its first line — use `INSERT … SELECT … UNION ALL`. Each is an F assertion that turns red
on a server that starts refusing.

**An upstream consumption declined, again.** DM-10 §13 names SVC-16 for `ListingPublished` and
`ListingUpdated`; no number in blueprint §10's list needs a listing, so DM-17 declines and records
an erratum, reopened when a category roll-up needs DM-10's taxonomy.


**An aggregate over nothing is NULL, and a NULL CHECK passes — in all six databases at once.**
Each engine's rule body is checked by a function comparing `array_agg` of the body's keys with
the expected list. DM-18's first full run accepted a body of `{}` in every database: `array_agg`
over no rows is NULL, not an empty array; the comparison was NULL; the conjunction was NULL; the
CHECK passed. Every seed and fixture had keys, so nothing on the happy path could have found it.
It is DM-12's `length(btrim(NULL))` in a new costume. **Wrap every function a CHECK calls in
`COALESCE(…, false)`, and plant the empty case.** DM-00 2.3 §19 says so.

**PostgreSQL numbers its second generated name, and the gate could not see it.** A foreign key
referencing a table with two partitions is cloned once per referenced partition, named
`…_fkey` and `…_fkey1`. DM-00 §11's third renaming case matched `_fkey$` and Gate 4 matched
`(_check|_key|_pkey|_fkey)$` — the second name, and every later one, was invisible to both.
ENG-04's piece table referenced a parent of six monthly partitions and would have shipped five
such names. Found by probing a scratch database after the gate passed, then made an assertion
(G5): the gate shown a planted two-partition reference must report one name under the 2.2
pattern and two under 2.3's. **A gate that matches a suffix must allow for PostgreSQL's
numbering.** Any earlier document with a foreign key to a partitioned table should rerun it.

**DM-00 §18 said two things that a unique key could not both allow.** "A retry is a new
`step_seq`" and "a retried step sends the same key" — with `saga_step_idem_uq` on the key, a new
row with the same key is refused. Found by writing the first retry test. They describe two
events: a resume after a crash (same pending row, same key) and a retry after a definite failure
(new row, new attempt, new key — replaying the old key would replay its failure). **Read a
primitive's rules against its own constraints before instantiating it.** DM-00 2.3 §18.

**DM-00's worked example named steps no engine has.** §18's F-03 example showed
`current_step resolve_qc_failure` and a step `quality_check`; DM-18 registers neither. The
example was rewritten to the registered names and DM-18's suite builds it and reads it back
(W01–W03). Examples are what later documents copy — DM-11's lesson, a third time.

**A consumer-side registry refused a whole class of producer.** DM-17's `audit_action` constrains
`service_id ~ '^SVC-[0-9]{2}$'`. Every engine is `ENG-0n`, so no engine's audit action can be
registered and no engine's `AuditRecorded` can be ingested — found only when DM-18 listed what each
engine audits. **When a contract has many producers, list every producer class against its
format.**

**A commit-time check answered a foreign key's question, and the audit caught it.** ENG-04's
deferred "slowest piece" trigger raised `KLK.PROMISE_NOT_SLOWEST` for a piece whose computation
did not exist — so the refusal named the FK, and the drop-and-rerun found the trigger as a
second cause. The trigger now declines when the computation is absent. DM-07's checksum lesson,
caught this time by the harness rather than by reading.

**Thirteen refusals were answered by a deferred check the fixture never satisfied.** ENG-04's
CHECK refusals inserted a computation with no pieces; the drop-and-rerun was then refused at
commit by the slowest-piece rule. Every refusal fixture now carries its slowest piece (`t.pc1`).
**A refusal fixture must satisfy the commit-time rules too, or the audit reports the commit.**

**A dead constraint, found by reasoning about the pins.** `commission_saga_uq UNIQUE (saga_id)`
could never fire: the commission's saga is keyed by the commission's own display ID, which
encodes its primary key, so two commissions on one saga already collide on the primary key.
Removed. **When a composite key pins a value derived from the row's own key, a separate unique on
the pinned value is redundant.** Lookup indexes that are never the answer (`saga_instance_ref_uq`)
are kept and the document says why.

**The blueprint contradicted itself on a phase.** D-23 ships simple personalisation in Phase 1 on
ENG-06; blueprint §26 lists "Commission Engine and custom builds" in Phase 2. The seed follows the
decision (D-23) — `custom_builds` disengaged, `full_commission` engaged with D-23's sentence as
its reason — and the conflict is amendment 46.

**An order closes and nobody is told.** DM-12's order goes `delivered → closed` by its own sweep and
emits nothing. DM-01 had always said it consumes "order closure" to start the vault's operational
clock; ENG-01's last step waits for the return window to close. Neither had an event to consume.
DM-12's delivery lesson one state later: **find the event that carries the fact, by name.**
`OrderClosed`, amendment 45.

**A producer's consumer list named the wrong engine.** DM-09 listed ENG-03 (Pricing) for four stock
events, explaining "the corporate engine's component availability is computed from these". The
corporate engine is ENG-02, which reads stock by command at feasibility. A consumer list written
by the producer records a guess about someone else's need; DM-18 §13's rule 1 makes the
consumer's document the commitment.

**plpgsql reads an `IF` condition up to the first `THEN`.** `IF NEW.state <> CASE … THEN … END
THEN` failed with "syntax error at end of input". Compute into a variable first.

**The catalogue's own count needed checking twice.** The reconciliation summary first said eleven
topics needed nothing new and eight upstream entries were declined; the tables said fourteen and
nine. Count from the tables, not from memory of writing them.

**A table that shortens a row loses the reason.** Amendment 1 read "67 → 68 authored documents
(companion identifier/data-flow doc)" in handoffs v2 and v3; from v4 the parenthesis was dropped,
and by the reissue nothing in the project said what the sixty-eighth document was. The only copy
of the reason was an old handoff in the user's Downloads, recovered by staging it. The reissue
names it as an identifier and data-flow companion — flagged to the user, because the source is
eleven words. When a list is condensed, keep the clause that says *what*, even if it drops *why*.

**The blueprint's own permission table ran off the page since revision 1.0.** Its artisan and
system rows sat in `td.k` cells — `white-space: nowrap` — and the ink scan of 1.1 flagged two
pages the first time it ran. Every row of that table now wraps (`<td><span class="mono">`).
The scan cannot see a second defect on the piece-lifecycle figure (§12, Figure 6): the last line
of "One chain, both stock postures" is clipped inside the SVG frame, as it was in 1.0. Not an
amendment, so not fixed; the next reissue should wrap it onto two lines.

**The blueprint source uses literal apostrophes**, the DM sources `&#39;`. An edit pair copied
from a DM document's style missed its target; the edit script now normalises the old string.

**ClickHouse 18.16 ends a statement at a semicolon inside a comment.** DM-17 v1.1's new landing
table carried `-- Accepted, DateRevised: the date agreed;` and the multi-query client cut the
`CREATE TABLE` in half at it, reporting unmatched parentheses at a line that looked fine. Never end
a comment line with a semicolon in a ClickHouse script.

**18.16 groups a constant key over no rows into one row of zero.** The made-to-order branch of
`stock_posture_now` (`SELECT 'made_to_order' AS posture, sum(...) … GROUP BY posture`) returned
`made_to_order 0` with no commission landed, and four unchanged v1.0 assertions (M07, M15–M17)
failed because the posture had a row it never had before. `HAVING listed_pieces > 0` removes it.
The old suite running unchanged is what caught it — the reason that step comes first.

**A Nullable sum in one branch of a UNION ALL made a view refuse to be created** with "Division by
zero": `metric_stock_posture` divides by a scalar subquery over the union, and 18.16 evaluated it
at `CREATE VIEW` with the Nullable branch. `sum(ifNull(units, 0))` fixed it. And 18.16 allows one
`JOIN` per `SELECT`: the promise view became one aggregation per commission with `anyIf`/`countIf`
instead of two joins.

**An erratum that says "register" needs a decision about where the rows live.** DM-17's registry
says every row "ships with its producer's contract"; DM-18 §15 says DM-17 "registers the engines'
entity types". v1.1 seeds them, insert-if-absent, and says why (a shipped document fixes them, and
nothing is ingested until they exist) — so an engine contract shipping the same rows later is a
no-op. Read an erratum against the document's own stated rule before applying it.

**Two suites never ran their grant-matrix tests, and reported a count that hid it.** DM-08's and
DM-09's results table was a `TEMP` table created by the superuser; after `SET SESSION
AUTHORIZATION` the app role could not insert into it, every `accepts`/`refuses` call in §M raised
inside its own handler, and the row was simply never written. The report counted what was left:
129 of 142, 108 of 122, "all passing". One line fixes it — `GRANT ALL ON result TO PUBLIC; GRANT
USAGE ON SEQUENCE result_n_seq TO PUBLIC;` — and DM-09 then showed a real failure nobody had
seen: M11 received a lot the fixtures had already received. **Count the assertion calls in the
file and compare with the report.** A suite that reports fewer rows than it has calls is lying.

**Two documents stated assertion counts their files never held.** DM-03's PDF says sixty; its
file has forty-six `must_*` calls and checks, all passing. DM-04 says fifty-three; it has forty-one.
Neither is a harness defect — every call prints — so the number on the cover was simply never
true of the delivered file. Each v1.1 amendment record says so. Count from the file.

**The handoff overstated the ledger's dedup defect.** v17 said a redelivered `PaymentCaptured`
"posts twice" in DM-03. It could not: `posting_event_uq` (D-31) refuses a second posting for one
event. What the broken `processed_event` did instead was make every redelivery *fail* — rollback,
retry, dead letter on a money topic, which blueprint §17 pages at any hour. Still Tier 1, but the
document says what actually happened. Read the whole schema before describing a defect's effect.

**The handoff said DM-04 would only "confirm" its outbox audit exception. It had none** —
`CHECK (topic = 'kalakar.money.payment.v1')`, closed. Check the file, not the list.

**Gate 4 caught a name written in the revision itself.** DM-08 v1.1's new key rule was first
called `outbox_event_key`; it ends in `_key`, Gate 4's pattern flagged it, and the suite went to
158/160 on the new schema. It is `outbox_event_keyed`. A suffix rule applies to names you choose,
not only to names PostgreSQL generates.

**DM-09's FK-clone loop had renamed one clone of eight.** PostgreSQL names the first clone of a
foreign key to a partitioned table `…_fkey` and the rest `…_fkey1`…`_fkey7`. v1.0's loop matched
`_fkey$`, renamed the first and left seven; its Gate 4 had the same blind spot, so both passed and
§13's rulebox said "all three are repaired". The widened pattern found the seven.

**OneDrive "Files On-Demand" placeholders cannot be staged.** DM-01…07 were cloud-only on the
user's laptop: `device_stage_files` failed with tar "Invalid argument", and `head` on them failed
the same way. The user chose "Always keep on this device" on the `Technical execution` folder and
every file then read normally. If staging fails on a file `ls` shows, ask for that.

**A refusal that names its rule.** v1.0's suites count any refusal as a pass, so a new assertion
for a column that does not exist yet "passes" against the old schema for the wrong reason. Every
v1.1 R-series uses `refuses_by` / `must_fail_by`, which passes only if the named constraint or
`KLK.` code is in the error. That is what makes "fails on 1.0, passes on 1.1" mean something; a
few R-assertions that hold an existing refusal pass on both, and each amendment record names them.

**No-wrap cells overflow into the next column, and the ink scan cannot see it.** Known since
DM-10, and it recurred in every revision: a new `td.k` holding `ConsignmentStatusChanged`,
`stock_movement_by_commitment` or a topic name ran under its neighbour. Look at every new table
at render, and wrap long identifiers as `<td><span class="mono">`.

**An erratum can forbid exactly what an old acceptance does.** Blueprint 1.1 §17 requires the
suppression digests to be recorded in SVC-15 before a key is destroyed. DM-01 v1.1 made that a
CHECK — an erasure may not be `executing` without `suppression_recorded_at` — and v1.0's
"a distinct approver is accepted" moved an erasure straight to `executing`. Run unchanged on the
revised schema it is the one failure of 47, and that failure *is* the erratum. Weakening the
gate to keep the old suite green would have shipped the bug; editing the old assertion would
have hidden it. What was done: the old text stays byte-identical, two R-assertions are placed
immediately before it (R01 shows the same move refused, R02 records the suppression), and it
then passes as written; the amendment record says so. **"The old suite must pass unchanged"
means the old text is unchanged and every departure is reported — not that a fixed defect is
kept.**

**A producer-class format refused the next producer, a second time.** DM-01's
`service_token_grant_service_form` and `token_mapping_service_form` were `^SVC-[0-9]{2}$`, so
ENG-06 could not be granted or issue the buyer's brief DM-18 §11 needs — DM-17's `audit_action`
lesson, in another document. v1.1 admits `ENG-` on the two issuing paths and deliberately not on
the detokenisation log (no engine reads), and R18 proves the log still refuses one. **When an
erratum adds a new kind of actor, grep every `_form` CHECK for the old class.**

**A service number was wrong in prose for three months.** DM-01 §06's worked grant rows and the
rulebox above them said "SVC-04 Payment"; SVC-04 is Provenance, Payment is SVC-10. Nothing
executes prose, so nothing caught it until the rows were reread to add new ones. **Check every
`SVC-nn` against the digest's §1 map when a table is touched.**

**The laptop link failed at the start of the session.** Every `remote-devices` tool was absent
(the server returned 502), so nothing could be staged. The handoff's fallback — start with a
document whose HTML carries its DDL inline — did not apply: DM-01's source elides about eleven
of its twenty-two tables with `&hellip;`, and no HTML carries the old suite. The session stopped
and said so; the user wrote "try again" and the tools appeared. **If the link is down, say so in
one message, list what is needed, and wait — do not rebuild a schema from a listing.**

**Seventeen of twenty-five new assertions failed on 1.0's files, and the eight that passed on
both were each explained.** R09, R10, R16, R18 and R20 hold refusals that were already there
under the same constraint names; R12, R14 and R19 accept rows 1.0 also accepts. Listing them in
the amendment record is what keeps "fails on 1.0" honest for the other seventeen.

**Gate 4 caught a hand-chosen name in a document shipped before the lesson existed.** DM-02's
`permission_group_matches_key` — a CHECK written by hand in August, exactly per DM-00 §04's
`<table>_<meaning>` — ends in `_key`, and the widened gate listed it beside fourteen partition
names. DM-14's `kill_switch_key` lesson came three months after DM-02 shipped, so nobody had
looked. It is `permission_group_is_key_prefix` in v1.1, and R13 names it. **Run Gate 4 over the
whole schema at every revision, not only the partitions the errata name.**

**Applying a convention's newer rule to a table no erratum named found a second instance.** DM-00
2.2 says a Shape B table is partitioned by a key the producer minted, never a clock the database
reads. DM-02's `auth_event` is partitioned by `recorded_at DEFAULT clock_timestamp()` with key
`(recorded_at, auth_event_id)`, and it is append-only yet absent from §11's register of 25 —
neither in §9's errata nor DM-18 §15's. No fact is lost today (SVC-01 writes its own log; nothing
redelivers it), so it was recorded as DM-02 open item 5 and joined to DM-09's `stock_movement`
question rather than changed. **When a convention tightens, grep every shipped table for the old
shape — the errata list only knows what someone thought to raise.**

**A mid-token break had shipped since August.** `availability.confirm_on_behalf` broke as
`…on_behal f` in DM-02 §06's twelve-groups table (a `td class="mono"` cell, not `td.k`, so the
width estimator never looked). The text-layer scan found it on the v1.0 PDF too. The column was
widened in v1.1. **Run `midtoken.py` on the shipped v1.0 PDF as well, so a pre-existing break is
known before the render is blamed for it.**

**"Confirm theirs" was wrong for DM-05 too.** §12b listed DM-05 among the outboxes that only had
to confirm their audit exception; its file had `CHECK (topic = 'kalakar.supply.artisan.v1')`,
closed — DM-04's story from October, again. Every outbox in this series was written before DM-00
2.2; **assume none has the exception until the file shows it.**

**A sole-cause audit read the wrong state and reported a second cause that was not there.** The
drop-and-rerun audit runs after the whole suite, so DM-05's R14 ("a retirement that names no event
is refused") was rerun against a tie R16 had already retired, and the finality trigger answered
first. On a fresh live tie inside the audit's transaction the CHECK was the sole cause. **An audit
of a refusal must run against the state the refusal was written for; when a later assertion
changes that row, build a fresh one in the audit's own transaction.**

**Created, and then nowhere to go.** DM-18 §11 confirmed DM-06's assumption — a made-to-order
piece is created at acceptance, in `draft`, with its maker — and DM-06's §9 erratum asked for
exactly that. Building it, the R-series created the piece, documented it, and then had no way to
move it: a commissioned piece is never listed or reserved, and every route into `in_fulfilment` in
v1.0's matrix ran through `sold`, which requires a reservation. The piece would have waited in
`documented` forever while ENG-01 tried to take it to the hub. Nobody had walked it. v1.1 adds
`documented → in_fulfilment` on `CommissionCompleted` under a `commission_bound` guard. **When a
document confirms that something is created, walk the created thing through the matrix to its
terminal state before calling the erratum carried.**

**An old fixture encoded the defect the erratum forbids, and the failure hid behind zero-row
updates.** Run unchanged on v1.1, DM-06's 148 gave 106 and 42. The 42 had three causes, found
by building the suite with one departure at a time: listing now needs an approved photograph
(34), `piece_004`'s first availability event was numbered **3** — a global counter, the exact
jump the gapless rule refuses (7), and a dedup fixture dated August 2024, outside every 1.6
partition (1; its twin "passed" on the missing partition). Most of the 42 were not refusals at all:
v1.0's `_t.must_fail` counts an `UPDATE` that matches no row as *accepted*, so one fixture's
failure cascades into a column of false "ACCEPTED but should have been refused". **Trace every
failure of an unchanged old suite to a cause before writing the departure list**, and expect a
cascade to dominate the count.

**The sole-cause audit moved into the assertion.** v20's DM-05 lesson was that a post-suite
audit reads the wrong state. DM-06's `_t.must_fail_by` does the drop-and-rerun itself, the moment
the refusal happens — `ALTER TABLE … DROP CONSTRAINT` (or `DROP INDEX` for a standalone unique
index) inside a subtransaction rolled back by a raised exception — so it always reads the state
the refusal was written for. 25 of the R refusals were audited, all sole causes. Z1–Z4 show it a
wrong rule, a two-cause refusal, an accepted statement, and a right one.

**The mid-token scanner could not see a one-letter tail.** `midtoken.py` requires both fragments
to be longer than one character, so `PieceStateChange` / `d` had shipped in DM-06's matrix since
August unflagged. The extended scan (same join, no length floor, identifiers from the source) found
it and three more one-letter tails. Nine layout defects that shipped in v1.0 were fixed in v1.1:
eight mid-token breaks and the consumed-events table, whose `td.k` cells ran under their
neighbours, plus three single nowrap cells the width estimate flagged. **Run the scan with no
length floor; widen to the measured need (≈1.63 mm per mono character at 7.8 pt, plus 4.4 mm),
or wrap; never estimate twice.**

**A number stated before it was counted.** The scope message told the user Gate 4 found "339
generated names" on v1.0. It returns one row per constraint *and* one per index, so a partition
key appears twice: 180 rows, **114 distinct names** (98 indexes, 66 of them backing keys, and 16
numbered FK clones). Corrected in the document and in delivery. **Count distinct names from the
gate's output before quoting a figure.**

**A new rule made an old one dead.** DM-06's `outbox_aggregate` (`aggregate_type IN ('piece',
'sibling_set')`) was implied by v1.1's `outbox_key_form` plus `outbox_event_type`: every own-topic
event is one of seven, each pinned to its aggregate, so a wrong aggregate always also failed the
key form. Found by trying to write its refusal fixture. Removed, and the document says why.

**A display rule weaker than its consumers'.** `piece_display_prefix` is `LIKE 'piece\_%'`; DM-11's
mirror requires `^piece_[0-9A-HJKMNP-TV-Z]{26}$` and ENG-06 computes `piece_ref` from `piece_id`. A
piece DM-06 accepts can be refused downstream. No erratum named it and the fix rewrites ~100
fixture literals, so it is DM-06 open item 6 (DM-02's `auth_event` precedent), and DM-06's new
`outbox_key_form` checks the prefix to match its own table.

**A dedup table ran out of months, and a suite that passed in August failed in November.**
DM-07 v1.0's `processed_event` was created with three partitions, August to October 2026. Its
153 assertions passed when it shipped; run on 14 November, two failed with "no partition of
relation found for row", because every consumer insert now lands in a month that does not
exist. In production that is a service that consumes nothing and raises on every event — the
1.5 dedup defect was the lesser problem. v1.1 creates seventeen months (to December 2027) and
§12 pages when the newest bound is within sixty days. **DM-11 ships October–December 2026 and
will fail the same way on 1 January 2027.** **Run the old suite on the day before believing a
cover, and grep every time-ranged factory for its horizon.**

**Two topic names that did not exist, and only one was on a list.** §9 carried DM-07's
`kalakar.commerce.order.v1`. Checking every topic the document names against blueprint 1.1's
map (`grep -oE 'kalakar\.[a-z]+\.[a-z_]+\.v1'`) found a second: `kalakar.identity.artisan.v1`
for `PublicProfileChanged`, which DM-05 publishes on `kalakar.supply.artisan.v1`. A consumer
configured from the document would have subscribed to a topic nobody writes and raised nothing,
so no maker's withdrawal would ever have reached a page. v1.1 makes the list a CHECK
(`processed_event_topic_consumed`), so the next misnamed subscription fails at its first insert.
**Grep every topic a document names, in every revision.**

**A green suite named eighteen real rules nowhere.** DM-07 v1.1's first full run was 194 of
194. The coverage check DM-18 introduced — every constraint and `KLK.` code against the test
file — found twenty-eight names no assertion used; eighteen were real (GI claim decision and
actors, a refusal's reason format, the run kind, the outbox status) and are now U01–U18, each a
sole cause. The ten left are explained: primary keys, a key implied by another, and an
encoder's own error that the checksum's decline makes unreachable. **Run the coverage check on
PostgreSQL revisions too, not only on MongoDB ones.**

**The handoff described the wrong harness.** v21 said DM-07's suite was "the same `_t.result`
style as DM-06's". It is `test.result` with `test.refuses/accepts/holds`, and `refuses` matches
the constraint name exactly or the message by prefix. Checked before assuming, as v21 said to.

**An old assertion's name claimed more than it tested.** DM-07 v1.0's "a repeated
processed_event insert reports zero rows" inserts once and counts one. v1.1 keeps its text,
moves its fixture into a partition, and proves the repeat with R01 and R02.

**WeasyPrint splits a long token to fill a line rather than moving it.** `table.t` carries
`word-wrap: break-word`, and WeasyPrint applies it eagerly: "refused repeatedly with
`CHAIN_HASH_MISMATCH`" broke as `CHAIN_HA|SH_MISMATCH` at 38, 40 and 44 mm, although the token
alone fits 40. Widening cannot fix it; `white-space:nowrap` on the token's span does, where the
token fits its column. **And identifiers in table cells measure ≈1.72 mm a character (8.1 pt),
not 1.55**: DM-07's field tables broke `timestamptz` in a 21 mm column until their mono was set
to 6.8 pt, DM-06's precedent.

**An exact-pair cut stopped at the wrong `</div>`.** `d.cut('<div class="box"><div class="bt">The
next document</div>', '</div>')` ends at the title's own closing tag, so the old box's text
survived below the amendment record on the last page. DM-06's box was shaped differently and is
clean. **Cut to a string unique to the end of the block, and read the last page of every render.**

**A note that only restates the table moves a whole page.** Adding a tenth row to DM-07's
register pushed its three-line note onto a page of its own; the note repeated the Shape column
and §04/§07/§09, so it went. Look for single-digit-line pages after every render (`pdftotext
-layout` per page, count non-blank lines).

**"No transcription is needed" was wrong for DM-10.** v22 said everything was on the laptop.
The executed files and the PDF were; the HTML source was only in the claude.ai project. It was
transcribed verbatim in twelve parts, assembled, rendered, and its `pdftotext` words diffed
against the shipped PDF: 21,282 words, 50 pages, zero differences. **DM-11 is the same** — check
`DM-nn\` for a `_source.html` before believing any line that says the source is local. The
v1.0 sources use straight apostrophes in prose, not `&#39;` or `&rsquo;`: an exact pair written
with an entity misses.

**Admitting the audit row made two clauses refuse it.** In DM-10's MongoDB validator,
`outbox_event_vocabulary` and `outbox_aggregate_vocabulary` both refused an `AuditRecorded` row
once `outbox_topic_is_own` let it through, so a refusal of a bad audit row had three causes and
the audit could attribute none. Each now **declines the topic clause's question** — the event
vocabulary judges only rows on the service's own topic, the aggregate vocabulary declines
`AuditRecorded` — and R2–R7 each name one clause. **Widening one clause means re-reading every
clause that judged the same field.**

**Seven mid-token breaks were inherited, not introduced.** `midtoken2.py` on the transcription
of DM-10 v1.0 found `publi|shed`, `uniqu|e`, `unpu|blish` (listing field table, Req column 13
mm), `listing_draft_never_pub|lished` (transition matrix Guard 42 mm), `craft_operatio|n` and
`collection_entr|y` (invariant table From 26 mm) and `kalakar.demand.catalog|ue.v1` (consumed
table Topic 40 mm). v1.1 widened the columns (Req 23, From 31, Topic 50) and split the guard into
two `nowrap` spans with a `<wbr>` after `listing_draft_`. **Scan the transcription before
revising, so a break is known to be the original's.**

**A rule written for one holder refused the second holder.** DM-11 v1.0's
`reservation_transfer_moves` was `transferred_from_cart_id IS DISTINCT FROM holder_cart_id`. With
`holder_cart_id NOT NULL` that meant "a transfer moves"; once F-09's corporate commitment made the
cart nullable, both columns null made it false, and every commitment was refused. E11 (an
acceptance) failed first, and `t.sole` then named the same constraint inside four other
assertions' second runs — the audit found the defect, not a test written for it. **When a NOT NULL
column becomes nullable, re-read every CHECK that compares it with `IS DISTINCT FROM` or `=`.**

**A new CHECK can break the old suite's fixtures.** DM-07 v1.1 added `processed_event_topic_consumed`.
DM-11's v1.0 fixtures P02–P05 insert topic `'x'` and group `'g'`, so the same CHECK would have
broken the rule that the old suite runs unchanged; DM-11's consumed topics were never misnamed, so
it was not added. **Grep the old suite's fixtures before adding a vocabulary CHECK.**

**A role-switching assertion cannot call the test schema.** E08 ran as the owning role and failed
with 42501 — not on the guard but on `t.ev()`, in a schema that role cannot use. Literal values in
any assertion that switches to a role other than the app.

**The coverage check, on PostgreSQL, found 26.** DM-11 v1.1's first full run was 176 of 176; 45
names were in no assertion. 19 are primary keys, keys that exist only to be referenced and the
three constraint triggers whose KLK codes A01–A11 name; 26 were real rules, now U01–U26, every one
a sole cause on its first run.

**Seven-plus-eight inherited breaks, fixed by width.** DM-11 v1.0's transcription had eight
mid-token breaks (an index name in a 58 mm column, consumer groups in 32 mm, KLK codes and column
names in a 36 mm Detection column, `availability.confidence` in a 30 mm Resolved-by column, and
`ReservationConfirmed` beside "versus" in a 38 mm question column). Widening fixed seven; the eighth
needed a `nowrap` span. **And a `td.k` (nowrap) holding "§05 · §06 · §09 · §10" in a 16 mm column
overlapped the next column — invisible to the ink scan, seen only on the page image.** Section lists
in amendment tables go in a plain `td`.

**An erratum's NOT NULL stopped the old suite at its first fixture.** DM-18 §15 asked that every
promise name its ENG-04 computation and read its rule as `promise.policy@n`. v1.0's `t.place`
writes the promise of every committed fixture without a computation and with `eng04.promise.v1`, so
DM-12's old suite, run unchanged on v1.1, stopped at line 154 — one error, and 152 assertions never
reached. Making the column nullable would have kept the old suite green and the rule fictional.
Instead the file has three departures — `t.place`, `t.prom` and G14 — each that erratum and nothing
else, their text otherwise byte-identical; with them all 152 pass. **Because the v1.1 suite cannot
then run on v1.0's schema, the proof of "fails on 1.0" is a second file: v1.0's suite unchanged with
the new blocks appended**, run on v1.0's schema (152 pass; every C fails except C02 and C09, each
explained). DM-01's precedent is "old text unchanged, every departure reported"; DM-06's is a
cascade traced to causes; this is the third form, and the amendment record names all three
departures.

**A listing kept from v1.0 had changed underneath it.** DM-12's revision regenerated every listing
whose table it touched — except `customer_order`'s first half, where only the `order_ref` regex had
moved to 0–7. The check that every listing line occurs verbatim in the executed v1.1 schema named it
(512 lines, one missing). **Run the listing check on every render, and regenerate every listing of a
table the schema script touched, not only the ones whose story changed.**

**The first consumer in a new role found three NOT NULLs.** A full commission is bought before its
piece exists. v1.0's allocation required a reservation and a piece, its line required a listing, and
its promise required a slowest piece — none of which a commission has at checkout. ENG-04 already
records "none yet" (DM-18 §09), so the promise's slowest piece became nullable with a commit-time
rule allowing null only on an order that waits on a commission. DM-11's lesson (§7, "the first
consumer of an upstream entity in a new role") a fourth time: list every NOT NULL the new role
cannot fill before writing a line.

**The coverage check found forty-one.** DM-12 v1.1's first full run was 194 of 194. The check —
every constraint, unique index and `KLK.` code against the test file — listed 77 names; 36 are not
rules (14 primary keys, 7 pin keys that exist only to be referenced, 3 commit-time triggers named by
their codes, 12 plain indexes) or cannot be a sole cause (`shipment_order_fk`, implied by the v1
single-destination FK while it exists). 41 were real — every timeline vocabulary, every foreign key
into the order, the outbox status pair, two `KLK.` codes — now U01–U41, every one a sole cause on its
first run.

**A scratch folder deleted the database.** Page images went to `w/pg`, which was also the PostgreSQL
cluster's data directory; `rm -rf pg && mkdir pg` removed it mid-session and the server stopped with
"could not open postmaster.pid". Nothing was lost — every run rebuilds from empty — but step 7 had
to re-init. The cluster now lives at `/home/claude/pgdata`, and `pgup.sh` names it.

**A narrow column split a two-digit number.** The amendment table's `#` column at 8 mm broke "10" to
"1 / 0" — invisible to the mid-token scan, which joins identifiers, not numbers. DM-11 used 10 mm.
And a 20-line listing that had sat mid-page in v1.0 was stranded under its caption once v1.1 lengthened
the listings before it; `.keep` fixed it. **Look at the last page of every amendment record, and scan
every page's last line for a caption.**

**The shipped PDF was itself wrong.** DM-13's transcription diffed against its shipped v1.0 PDF
gave 74 differences, almost all page numbers — because the shipped PDF had five listings missing.
The v1.0 HTML carried `<<<SCHEMA caption|first|last>>>` markers that the build was meant to
expand; the PDF was rendered without expanding them, WeasyPrint read `<<<SCHEMA … (body -` as a
tag, and the pages printed debris like `<< 0)>>>` where the rule version, the hamper component,
the plan line, the allocation and the impact report should have been. The cover's 30 pages were
30 pages of a document missing five listings. `assemble13.py`'s faithful mode reproduces the five
markers literally; with it the word diff was zero and `pdftotext -layout` byte-identical, and the
v1.1 render (37 pages) carries the listings. **When a word diff will not reach zero, check the
shipped PDF for build debris before doubting the transcription.**

**The coverage check found eighty-six, most behind a guard.** DM-13 v1.1's first full run was 299
of 299; 141 names were in no assertion. 55 were not rules or cannot be a sole cause (21 primary
keys, 6 commit-time triggers named by their codes, pin keys, two templated `KLK.%_` codes, and six
implied rules the amendment record names). Most of the 86 real ones were CHECKs a BEFORE guard
answers first (state vocabularies, reason formats, "has time" rules). They were written in an
hour with two helpers: `t.offs(VARIADIC tables)` returns `ALTER TABLE … DISABLE TRIGGER USER;` for
each, prefixed to the statement and run as the owner, so the sole-cause rerun disables them again;
and `t.copy(tbl, idcol, id, overrides)` inserts a copy of a persisted row with fields changed, for
tables with no base row. 83 sole causes on the second run; the three that were not found two
fixture slips and **one dead rule** (`impact_report_pieces_positive`, implied by
`makers_within_pieces`), removed.

**A new series reused an old series' letter.** The coverage assertions were first named U01…,
and DM-13 v1.0 already had U02–U05 (hamper units): `t.result`'s primary key stopped the suite at
the first duplicate. They are C01–C86. **List the letters the old suite uses before naming a new
series** (`grep -oE "t\.(no|ok|pass)\('[A-Z]+"`).

**A new release rule answered an old refusal first.** `supply_commitment_released_cites_movement`
sorts before nothing M06 expected, but it fires at the UPDATE, before the commit-time
`KLK.SUPPLY_UNCOMMITTED` M06 names; M06 failed alone in a 272-run. The departure gives M06's
release a movement so that the rule it names still answers. A row CHECK always beats a deferred
check; **when an erratum adds a row CHECK, grep the old suite for every commit-time code on that
table.**

**The erratum asked for a format DM-00 forbids.** DM-18 asked DM-13 to check the production run's
commission reference "against `comm_`", and DM-12 v1.1 stores `allocation.commission_ref` as the
`comm_` display ID. DM-00 §09 says a cross-service reference is a plain `uuid`, which DM-13's
column already was. DM-00 governs: DM-13 keeps the UUID and requires a v7, and DM-12's form is
raised as an erratum on DM-12 (§9). **Read an erratum against DM-00 before reading it against the
nearest precedent.**

**The session started from a superseded handoff.** The user attached v25; the laptop already held
v26, DM-13 v1.1 and a `DM-13\v1.1\` folder, all from a session two days earlier. The folder
prompt went unanswered at first, and while waiting the session transcribed DM-13's 113 KB source
again — an hour of work already done. Found the moment the folder listed. **List `Technical
execution` for `KALAKAR_HANDOFF_v*.md` and the target document's `v1.1\` folder before any work;
the newest handoff governs, whatever was attached.**

**The suite connected to its database by name.** DM-14's race test opens two `dblink` sessions
to `dbname=kalakar_campaign`. Run under a scratch name it raised "database does not exist" at
line 512 and stopped; the report never ran, so the first reading was not a count at all. A
second attempt then failed with "role already exists", because the scratch database still owned
objects and `DROP ROLE` runs in another. `run14.sh` drops every scratch database first and runs
under the real name. **Run every suite under the database name its own helpers use.**

**A new series reused an old series' letter, again.** v26 §7 said to list the letters before
naming a series. The errata assertions were written as R01…; DM-14 v1.0's R-series is sixty-two
redemption assertions, and `result_pkey` stopped the suite at the first duplicate. They are
A01–A40 and the coverage series U01–U32. The lesson was in the file and was not run; **grep the
letters (`grep -oE "t\.(no|ok|check)\('[A-Z]+"`) as the first command of the test script.**

**An old gate counted exactly, so every new trigger is a departure.** G17 asserts all triggers
`ENABLE ALWAYS` **and** that there are exactly thirteen. Revision 1.1's `banner_asset_guard` made
it the one failure of the old suite (272 of 273) and the one departure. The count is worth
keeping — it is what notices a trigger added without `ENABLE ALWAYS` — but it binds every future
revision. **Before adding a trigger, table or partition, grep the old suite for exact counts**
(`= 13`, `count(*) =`) and plan the departure.

**A guard answered a fixture that changed two things.** A26 meant to move a withdrawn image back
to approved, and also cleared its recorded withdrawal; the immutability rule fired before the
edge check, correctly. The fixture now changes only the state. A refusal fixture changes one
thing — DM-11's rule, in a guard rather than a CHECK.

**A consumer named in two documents declined in a third.** DM-10 names SVC-19 for
`CollectionChanged` and DM-18 §13 keeps it. DM-14 §09 had always omitted a retired collection's
feature at read, so no write would follow the event; DM-14 v1.1 declines it and raises the
erratum, DM-13's `AssetErased` precedent. **Before consuming an event a list assigns, name the
write it causes; no write, no consumer.**

**The handoff described DM-15's project source wrongly, in the easy direction.** §2 said DM-15's
project HTML held unexpanded `SCHEMA` markers. It held every listing expanded and coloured. It was
still not on disk, so it was transcribed in four parts with twenty-one line-range markers
(`<<<L caption|a-b>>>` against the executed v1.0 file, `K` for a `.keep` listing) and matched the
shipped PDF on the first assembly: 20,076 words, zero differences, `pdftotext -layout`
byte-identical. DM-15 colours JS differently from DM-10: a quoted string is `.kw` only if it is
snake_case (`'processed_event'`, not `'retained'` or `'en_IN'`), other strings are plain, comments
`.cm`. **Read one listing's spans before writing the colourer.**

**An old gate's fixture list encoded the old world.** X11 holds every topic a search template
names to a list of real topics in the test file. The erratum that fed the help-article template
from DM-16's support topic made X11 fail on the v1.1 schema, and X12 with it (its plant is
reported beside the real one). The list gaining the topic is the one departure. **When an erratum
names a new topic, grep the old suite for topic lists.**

**`table.t` outranks `.keep`.** A field table's header stranded at a page foot; adding `keep` to
the table's class did nothing, because `table.t { page-break-inside: auto }` is more specific
than `.keep`. Wrap the table in `<div class="keep">`.

**A suite with its own coverage check made the new clause a failure, not a departure.** DM-16
v1.0's Y01 and Y02 read every live clause and fail if any is named by no assertion. Run unchanged
on the v1.1 schema, the old suite gave 534 of 536 — the two coverage checks, finding
`processed_event_topic_consumed` unnamed. The errata block was inserted before section Y rather
than appended at the end, so it names the clause before coverage is read, and the old text stayed
byte-identical. **Where a suite ends with a self-check, insert new blocks before it.**

**v27's list for DM-16 missed an event DM-16 owed.** The banner named the audit exception, the
commission consumption and SVC-16; DM-18 §13's support-topic row says `TicketClosed — proposed …
DM-16 publishes it` (amendment 37), and blueprint 1.1 applied the amendment. Found by reading the
catalogue row for the document's own topics, not only the consumer lists that name it. **When
revising a producer, read every row of its own topics in DM-18 §13.**

**A document cited its own test IDs in a form the suite does not print.** DM-16's prose says D04,
D06, D07; the suite numbers the notification database's dedup series D1–D8 (no padding). Not
corrected piecemeal — the revision kept the document's form and the amendment record says so.

**DM-16 colours JS a third way.** Every quoted string is `.cm`; a string is `.kw` only if it is
snake_case of thirteen characters or more (`'allows_opt_out'`, not `'is_urgent'`); keywords are
`var function return true false` only (`for` is plain). `assemble16.py` encodes it; the word diff
cannot see colour, so look at one listing against the shipped PDF.

---

## 8 · PATTERNS — reuse these

- **Composite FK to pin a denormalised value**, so a rule becomes a CHECK that cannot be lied to.
  DM-02's machine elevation; DM-06 uses it twice.
- **Single-row counter as a serialisation point.** DM-02's SUPER_ADMIN floor, DM-03's reserve.
- **The verdict must agree with its own numbers.** DM-03's trial balance.
- **Recompute derived values as constraints.** DM-04's GST rounding.
- **Requester ≠ approver, on the row.** DM-01, DM-02, DM-03, DM-05, DM-06.
- **Mirror sequence high-water mark**, so a stale projection is detectable. DM-05's
  `vault_consent_seq`, DM-06's `availability_event_seq`.
- **Set-once boolean maintained by a trigger**, so a fact about history can be read by a CHECK.
  DM-06's `has_been_at_hub` is how D-25 stopped being a sentence.
- **Evidence on the row instead of a grant**, where a grant cannot distinguish two callers.
- **Reference tables the app role reads and cannot write**, so a state machine cannot be widened
  at runtime by the service that must obey it.
- **Append-only + hash chain** for anything that is evidence.
- **Reason codes mandatory on every terminal state**, matching `^[A-Z]+\.[A-Z_]+$`.
- **Money is `bigint` minor units beside an explicit `currency_code`.** Percentages are bp.
- **Dates that matter are computed in IST.**
- **One constraint, one job.** Where two constraints could refuse the same input, make the
  narrower one decline — otherwise one of them is permanently untestable.
- **A derived idempotency key as a column, not only in `processed_event`.** Where a duplicate
  write *appends* rather than overwrites, dedup alone is not enough: the duplicate is a valid
  record and a false fact. DM-07 carries `source_event_id` with a partial unique index over it.
- **Freeze a subset of columns with a trigger, not a grant**, where one row mixes facts the
  platform may record with facts it merely reads. DM-07's `gi_registration`.
- **The absence of a row as the alert.** A control's log written only on completion means
  "no run finished yesterday" is the signal, and cannot be satisfied by a row claiming to be in
  progress. It also keeps the table append-only.
- **Two implementations of a hash, and a test that they agree.** A single implementation makes a
  chain a checksum of itself. DM-07 has the TypeScript writer and a SQL verifier, both written
  from the spec, compared over fixtures in CI.
- **A state machine held across rows, not in a column**, where the table is append-only. DM-09's
  `qc_attempt`: one row per completed inspection, an insert guard enforcing the sequence, and no
  status column to update. The queue becomes a query. This is the only honest way to give an
  append-only table a lifecycle.
- **A pinned value beside the thing it was derived from, with a CHECK that they still agree.**
  DM-08 pins the courier's volumetric divisor onto the consignment so the recomputation can be a
  CHECK, and pins the cluster's weekday onto the departure slot so the date can be checked
  against it. A CHECK cannot reference another table; copying the one number it needs is what
  turns a claim into an enforced fact.
- **Read live or pin, and say which.** A rule that governs how to behave *now* is read live
  (DM-08's `logistics.serviceability`); a rule a past decision was made under is pinned
  (everything else in DM-00 §19). Getting this backwards freezes a policy or silently re-judges
  a decision.
- **A guard, not an `ORDER BY`**, for anything that is a rule rather than a preference. DM-09's
  FEFO holds for the write paths nobody has written yet — the support script, the backfill, the
  bulk assembly job — and the error names the lot that should have been used.
- **A CI gate that scans for a column that must not exist.** DM-08 has no latitude or longitude
  anywhere and proves it against `information_schema.columns`; DM-09 proves D-05 the same way, by
  scanning for quantity columns outside the three tables allowed to have one. An absence enforced
  by a policy is an absence until someone has a deadline.
- **The verdict checked against its own evidence.** DM-09 refuses a minor QC verdict carrying a
  major finding — which is what commercial pressure looks like in a database. Same shape as
  DM-03's trial balance and DM-08's freight allocation summing to the whole.
- **Two error codes where two failures need two runbooks.** DM-09's `PACK_WITHOUT_QC` (nobody
  looked) versus `PACK_WITHOUT_PASS` (somebody looked and said no). A single "not packable"
  would have merged a process gap with a pressure signal.
- **Retirement as the existence of a document nobody can remove.** DM-10's `craft_alias` is keyed
  by the retired craft's ID in a collection where no credential holds update or remove, and the
  craft beside it has no status field to flip back. Retired once (duplicate `_id`), forever (no
  grant), never reissued (the craft document cannot be removed either, so its `_id` stays taken).
- **Shapes in the validator, edges in the filter, irreversibility in the grant.** Where the store
  cannot see the previous version of a document, every state's shape is a clause, every
  transition is a conditional update naming the from-state and version, and anything that must
  never be undone lives where no credential can undo it.
- **Named clauses and a per-clause refusal audit** — the document-store form of constraint names.
  Every validator an `$and` of small clauses named in `$comment`; a refusal passes only if exactly
  the named clause fails on a scratch copy.
- **Invariants stored as data.** Cross-collection rules as pipelines in a reference collection the
  app reads and cannot write, run by CI and the night job from one text; each proved able to fail
  with a planted defect.
- **Prove a gate can fail.** DM-10's closure and count gates are each shown a planted bad schema
  (`listing.seo.available_count`) and must name it. A gate that has only ever passed proves
  nothing.
- **Status says only whether the page exists.** A listing for a sold one-of-one stays published;
  "sold" is composed from SVC-08 like "4 available". Unpublishing on sale would make the catalogue
  a third writer of the sale.
- **A mirror holds only facts the other side authored.** DM-11's candidate refuses SVC-03's
  `reserved` and `sold` by CHECK, because they are echoes of its own decisions; mirroring them
  makes a service lag behind itself (a late capture refused for a piece it knows is free).
- **The binding is one column on the bound object's row**, guarded against re-pointing, pinned to
  the holder's state by a cascading composite FK, and checked at commit — instead of a partial
  unique index over a history table, which cannot distinguish "sold" from "sold and returned".
- **A gapless per-entity sequence** where one entity's events cross partitions. Consumers apply,
  skip or hold; a skipped number stalls loudly instead of corrupting quietly.
- **A release cites the outside world's terminal answer.** DM-11 copies DM-04's failure class onto
  the row and refuses the one class that may have succeeded (`gateway_timeout`).
- **Born in a later state rather than revived from a terminal one.** F-16 rebinds and F-03
  substitutions are new reservations born `confirmed`, naming the original.
- **Prove the race with two real sessions at two isolation levels.** SERIALIZABLE gives 40001;
  READ COMMITTED must still refuse by the row's own guard. The second proves the schema, not the
  transaction.
- **The refusal audit as the pass criterion.** `t.no` passes only if the expected constraint,
  `KLK.` code or SQLSTATE fired, so the audit cannot be skipped and a wrong-reason pass is a failure.
- **A count may exist only on the way to becoming objects, and must agree with the rows it
  became.** DM-13's commit-time check counts boxes against hampers, plan sums against the BOM, box
  contents against components, and dispatch coverage against boxes — and reports the cause (an
  over-drawn line) before the symptom (an over-full box).
- **Pin acceptance itself into the key.** DM-13's order references the version by a seven-column FK
  that includes `accepted_at`, so an order on an unaccepted version, or a drifted copy of the total,
  is a key violation rather than a review comment.
- **A claim that waits for the clock that makes it true.** DM-13's impact report may say "rupees
  paid" only at delivery + 7. Say plainly that a clock is not a receipt.
- **A v1 exclusion that keeps a column's privacy class single.** DM-13 refuses proprietorships and
  `P`-holder GSTINs, so `legal_name` and `gstin` are never personal; admitting them is a token column
  and a dropped CHECK — D-28's readiness pattern applied to privacy.
- ~~**Name the widening when a partition key causes one.**~~ **Withdrawn in v33:** DM-08's "per-month"
  index held a clock-read partition key and so dedup'd nothing; the real form is the next pattern.
- **A dedup that must cross the partition key lives in its own unpartitioned table**, written by
  the log's own trigger so no handler can forget it (DM-04 `gateway_event_seen`, DM-08 v1.2
  `tracking_event_once`).
- **A timer that stops at checkout, physically.** DM-14's redemption: unbound must expire, bound must
  not (two one-directional CHECKs), and the sweeper's index is partial on unbound rows, so no sweep
  can find a redemption whose order is paying. §12's `payment_pending` reasoning, made a row shape.
- **Evidence from an engine the database cannot call.** DM-14 records ENG-03's rule version, the
  worst item's *headroom* and the discount it would take, and the verdict must agree with both. No
  floor is copied or invented; the check is applied at publication and again at bind for the lines
  actually ordered, which covers items that did not exist when the coupon was published.
- **A kill-switch that fails closed, at grant points only.** Read at reserve and bind, never at
  confirm or release — a buyer who paid the discounted price is recorded, not refused. A missing row
  reads as engaged.
- **Edit a draft, bump its version, drop its evidence — in the guard.** DM-14's coupon guard derives
  `definition_version` and `scope_count` on every write and clears a pinned simulation when the
  definition changes; a four-column key then makes stale evidence a key violation.
- **Configuration that cannot become deployment.** DM-14's theme tokens pass a CHECK that every leaf
  is a number or a string from an inert alphabet, refusing markup, `url(` and `expression(`.
- **Two axes where a vocabulary mixes them.** Blueprint §16's seven coupon "types" were four benefits
  and two eligibilities (and one rule set). Two columns, not a combinatorial list.
- **A safety step made a shape.** DM-15's EXIF stripping: no master without sanitisation evidence,
  no state after `received` without the raw purge recorded, every storage key recomputed by the
  validator from the document's own `_id` (`master/<id>`, `variant/<id>/<p>.<f>`, `pub/<id>/`) so
  nothing can point a public path at the quarantine, and a gate that no property is named like the
  forbidden data (G9). A pipeline can skip a step; it cannot write a shape the validator refuses.
- **Effective-dated configuration without an exclusion constraint.** Permanent versions, effective
  at the instant of approval, two unique indexes, order as a stored invariant (DM-00 2.0 §23).
  Giving up scheduling is what makes overlap impossible by construction.
- **A mirror whose stale writes hit the primary key.** DM-15's consent mirror upserts filtered on
  `seq < n`; an older event matches nothing, tries to insert an existing `_id`, and is refused by the
  store — out-of-order delivery refused with no code path to forget.
- **Erasure as evidence.** In a versioned, replicated bucket a DELETE is a marker. DM-15 purges every
  version in every region and writes a permanent record listing each `(region, key, version_id)`,
  with clauses that every key appears in every region and the master is included.
- **Authored data in the repository, derived data in the projection.** A rebuildable index cannot
  hold the only copy of anything people wrote; every document records the config release it was
  analysed under.
- **Gate what you cannot execute, and say so.** Templates, maps and redaction ran in JavaScript with
  planted defects; the cover and every listing say "not executed".
- **A record that must outlive the person it protects is not the index erasure clears.** DM-16's
  suppression digest: HMAC of the contact point under a non-rotating pepper, stored beside nothing,
  written by the vault by synchronous command **before** it destroys the key, in the one
  collection a gate allows to hold it. DM-00 2.1 §14.
- **A policy boundary as a shape.** DM-16's assistant cannot record an answer without one of five
  topics and a citation to a live article on an allowed topic, nor a refusal without naming one of
  four subjects and offering a person; a grievance can never be in the assistant state. The data
  model cannot make the assistant right, but it makes the policy unrecordable rather than
  merely discouraged — and every answer is on the record with its source and version.
- **Parameters, never prose.** A notification stores template key, version and typed parameters;
  the rendered message is never kept, so it cannot leak, be edited, or outlive its template.
- **Two derived keys for two operations.** `dedup_key` (event / recipient / category) makes a
  redelivered event one notification; `send_key` (notification / channel / template@version) makes
  a retried provider call one send and is the provider's idempotency key. The template version in
  the key is deliberate: a corrected template is a new message.
- **Prevention in the writer, detection in an invariant.** The dispatcher re-reads the consent
  mirror before every send; `inv_pending_still_consented` is how a dispatcher that stopped doing so
  is found by morning. Say which is which.
- **Prove the checker can fail.** A harness shown wrong expectations it must reject (Z-series), so
  a green suite is evidence about the schema and not about a permissive checker.
- **A transcription by line-range markers.** Prose written by hand, each listing a marker
  `<<<L|K caption|a-b>>>` against the executed file, expanded and coloured by the document's own
  rule, then the word diff against the shipped PDF to zero; the revision maps every unchanged
  range to the new file by content and gives changed listings new ranges (`assemble15/16.py`,
  `revise15/16.py`). DM-15 and DM-16 both matched on the first assembly.
- **Instantiate a clause only where it can fire.** A primitive's clause whose question cannot
  arise in this collection is a dead message and an uncoverable name.

- **Partition by the producer's key.** An append-only fact delivered at least once is keyed and
  partitioned by the UUIDv7 its producer minted, so a redelivery always lands on its first copy;
  the action's timestamp is checked against the ID's millisecond. DM-17 §04, DM-00 2.2 §11.
- **A seal by row lock, not a settle window.** Every writer holds its day's row `FOR SHARE` until
  commit; the seal is an `UPDATE` that waits for all of them; a sealed day refuses the next write.
  No figure invented, and the late commit is tested with two real sessions (DM-17 §07).
- **A stored hash under a CHECK that recomputes it, and a second implementation.** The leaf cannot
  disagree with its row, and a verifier in another language must reach the same roots — including
  a tree-shape sweep across every power-of-two boundary and a tamper case (DM-17 §05).
- **Keep what a later proof still needs.** A disposal keeps the leaves another day's root is made
  of before it drops their rows (DM-17 §10).
- **A release table for figures, null where no source gives one.** A metric that needs an
  unreleased threshold shows its evidence and withholds its verdict (DM-17 §14).
- **Floor assertions.** Where the executing server cannot refuse what production will, record
  what it accepts as an assertion that passes only while the floor is observed (DM-17 F-series).

- **A process's vocabulary as rows.** Kinds, steps (forward or compensation), compensating actions
  and status edges in reference tables the app reads and cannot write; a saga pins its kind's key
  pattern and its step's kind by foreign key. An unregistered step is a key violation, and
  blueprint §24's fault injection iterates the step table (DM-18 §05).
- **A key derived from the row it is on, with the attempt in it.** `saga_ref:step:attempt`,
  recomputed by CHECK: a resume re-sends the same key, a retry after a decided failure earns a new
  one, and two live attempts cannot exist (DM-18 §05).
- **A generated column inside a composite foreign key**, so a state of the referenced row is part
  of the key: a resolution must name a row that *was* `manual_required`; an accepted commission
  must name a quote that *was* quoted (DM-18 §05, §11).
- **Null with a stated behaviour.** Every unsourced figure ships null, and the document says what
  the engine does meanwhile, in the direction that costs nobody money or a promise (DM-18 §04).
- **A ceiling in the shape.** A rule version may shorten the seven days and never lengthen them;
  an alert threshold may only be raised above its definitional floor (DM-18 §10).
- **A narrower check that declines the foreign key's question** — DM-07's lesson made a habit for
  commit-time triggers (DM-18 §09).
- **Draft by machine, approve by person.** A system principal may author a successor rule version
  from an upstream event and can never approve one (DM-18 §08).
- **One file, standalone sections.** Six databases' migrations in one emitted file, each section
  complete from `CREATE ROLE` to `RESET ROLE`, so the identical primitives are reviewed side by
  side and any section can be split off unchanged (DM-18 §03).
- **An edit of the authority as a script of exact pairs.** The blueprint reissue is
  `reissue.py`: every change an (old, new) pair asserted to occur exactly once in the previous
  revision, so a pair that misses stops the build; the catalogue table is transcribed by a second
  script from DM-18 §13's HTML, never retyped; rerun from empty, the output's checksum matched.
- **An errata revision as two scripts and a library.** `dmNN_build.py` turns the shipped schema
  and suite into v1.1 by exact pairs (a missed pair stops the build), appending an R-series;
  `reviseNN.py` edits the HTML the same way, and every changed or new SQL listing is cut from the
  executed v1.1 schema between two marker lines and coloured by `revlib.Doc.color`, which
  harvests the keyword set from the document's own `<span class="kw">` spans (pass `dq=True` for
  documents that colour `"C"` as a string). A listing therefore cannot drift from what ran.
  Additive columns go last (`ALTER TABLE … ADD COLUMN`) when the old suite inserts positionally.
- **An order that is a guarantee, made a shape.** Where step A must precede irreversible step B
  (suppress before shredding), record A's success on the row and refuse B's state without it,
  plus a second one-directional CHECK refusing A on rows that have no B (DM-01 v1.1 §07).
- **A transcription verified against the shipped render.** When a source exists only in a tool
  result, write it out, render it, and diff its words against `pdftotext` of the shipped PDF; a
  zero-difference diff is the evidence the edit script runs on the real document.
- **A queue for events that arrive early, guarded so it holds nothing else.** Where a consumer
  applies by a gapless per-entity number and the events cross partitions, an event above the next
  number is recorded in `processed_event` and kept in a mutable table keyed `(entity, number)`;
  a guard refuses to hold one that should be applied (+1) or skipped (≤), with the verb in the
  message; applying it deletes the row in the same transaction; the oldest row is the stall alert.
  Three codes on the mirror — regression, gap, unsequenced — because they are three consumer bugs
  (DM-06 v1.1 §13).
- **Walk a created entity to its end.** A creation path is not carried until the entity can
  reach a terminal state through the matrix. DM-06's commissioned piece could not (§7).
- **The audit inside the assertion.** `must_fail_by` drops the named rule and reruns at the
  moment of refusal, so it reads the right state; a Z-series shows it failing (DM-06 v1.1).
- **A decision about a cited thing lives beside the chain, keyed on the thing.** DM-07's
  `withheld_asset`: a hashed link cites a photograph forever; Media's withdrawal or erasure is a
  mutable row keyed on the asset, moved only forward by a guard, and the page joins it. The chain
  still verifies, and nothing about a person reaches a permanent record (DM-07 v1.1 §08).
- **The dedup row names the topics consumed.** A CHECK on `processed_event.topic` turns a
  subscription to a topic that does not exist into a refusal at the first event (DM-07 v1.1 §10).
- **The old suite plus the new blocks, on the old schema.** When an erratum makes the v1.1 suite
  unrunnable on v1.0 (a NOT NULL its fixtures do not write), build a second file — v1.0's suite
  byte-identical with the new blocks appended — and run it on v1.0's schema. That is the "fails on
  1.0" evidence; the v1.1 suite carries the departures (DM-12 v1.1).
- **A commit-time rule for a fact on another row.** A commission line holds commissioned objects and
  no other line does, and a promise may leave its slowest piece unnamed only where the order waits on
  a commission: both need the line or the allocation beside the row being written, so both live in
  the deferred `order_complete` with their own `KLK.` codes (DM-12 v1.1).
- **Choices, never words.** A personalisation option is a slug key to a slug value, checked by a
  total function; an inscription is refused because it is free text and may name a person, and
  admitting it would be a token column and a dropped CHECK (DM-12 v1.1 `options_are_fixed`).
- **Transcribe the prose, generate the listings.** A transcription writes the prose by hand and
  expands each SQL listing by marker from the executed v1.0 schema; the word diff against the shipped
  PDF proves both (DM-12, `assemble12.py`).
- **A sole-cause audit for a harness that has none.** The pre-DM-18 suites' `must_fail_by` checks
  only that the named rule is in the error. After the green run, generate from the R-group one
  transaction per CHECK refusal — `ALTER TABLE … DROP CONSTRAINT <rule>`, rerun the statement,
  expect acceptance, `ROLLBACK` — so a second cause sorting after the named one is found. DM-02:
  eight of eight sole causes.
- **Coverage behind a guard.** For a CHECK a BEFORE trigger answers first, ask it with the
  table's user triggers off inside the statement, as the owner (`t.offs`), and build the row as a
  copy of a persisted one with one field changed (`t.copy`); the sole-cause rerun turns the
  triggers off again, so the CHECK is the only rule asked (DM-13 v1.1, C01–C86).
- **A faithful transcription of a defective render.** When the shipped PDF is wrong, the
  transcription proves itself by reproducing the defect (a flag in the assembler), and the revised
  source fixes it as a recorded change (DM-13 v1.1 item 11).
- **Another service's verdict, recorded beside the reference and checked at exposure.** Where a
  row references another service's object whose standing can change (a Media asset approved,
  then withdrawn), keep a forward-only mirror keyed by the object, naming the subject it was
  judged for; check it at the one moment the reference is exposed (a banner scheduled), and let
  later decisions be recorded rather than cascaded, so the read omits what is no longer approved
  and no consumer write fails on a frozen row (DM-14 v1.1 T-14.16; DM-07 1.1's withheld asset).

- **One function makes a month, completely.** Bounds, owner, guard (`ENABLE ALWAYS`), grant and
  index names in one statement; the schema's factory calls it and so does the scheduled job, so the
  two cannot drift; owner-only, `KLK.PARTITION_NOT_A_MONTH` for a non-first day (DM-09 v1.2).
- **A swap by name, not a rename the code sees.** Expand into a new parent, dual-write without the
  behavioural triggers (they already applied the movement), backfill, add the rules NOT VALID, then
  in one transaction retire the old family's names and give the new family the ledger's; the code
  never changes the name it writes. Contract only after a field-for-field check in the same
  transaction (DM-09 `DM-09_migration_v1_2.sql`).
- **A migration proved by catalogue equality.** The migrated database's constraints, indexes,
  triggers, bounds, owners, grants, function bodies and columns, row for row against a fresh build,
  with the one intended difference named (V09).
- **A departure applied by position, proven by an identical audit.** When a fixture's form must
  change, change it where the statement uses it, and show the refusal messages unchanged between
  the old and new schema.

---

## 9 · BLUEPRINT AMENDMENTS — 1–50 applied in reissue 1.1, 51–53 in reissue 1.2

**Applied in blueprint reissue 1.1 (October 2026).** Kept because every document cites these
numbers; the reissued blueprint's §29 maps each to its change and its raising document. A new
amendment raised by an errata revision starts at 51 and is held for the next reissue. **51–53 were
applied in reissue 1.2 (November 2026, `reissue12.py`); the next starts at 54.**

| # | Target | Change |
|---|---|---|
| 1 | §25 | 67 → 68 authored documents |
| 2 | §13 | `machine_eligible` flag in the permission catalogue description |
| 3 | §17, D-37 | Per-principal → per-`(principal, retention class)` DEK |
| 4 | §17 | Suppression digest is not a blind index — §17 and DM-00 §14 conflict. **Resolved on DM-00's side by 2.1 §14 (DM-16 §06); the blueprint's wording still needs it** |
| 5 | §13 | Two propagation speeds: permissions at token refresh, session revocation immediate |
| 6 | §13 | Name the bulk-payout dual-control threshold |
| 7 | §10 | Name SVC-03's evidence tables as immutable, backing DM-00 §11's register |
| 8 | §12 | Say whether piece rework is an expected path or an exception |
| 9 | §09 | Add `VerificationReferenceMinted` to the provenance topic's key events |
| 10 | §13 | Add a `provenance` permission group; `provenance.gi.verify` is dual-control |
| 11 | §13 | "Append-only tables are range-partitioned by month" contradicts DM-00 §11's Shape A, which hash-partitions provenance and four others — and is right to |
| 12 | §10 | Name SVC-04's GI claim and verification records as immutable (backs DM-00 §11's register) |
| 13 | §10 | **Shipments have two owners.** SVC-09's entry owns "shipments (D-28)"; SVC-11's owns "outbound shipments"; neither acknowledges the other. DM-08 §10 splits them — customer-facing shipment stays in SVC-09, carrier-facing `consignment` in SVC-11, keyed `(courier_id, awb)`, minting no display ID because the AWB is the identity. The amendment should say so, or a reader of the blueprint alone builds it twice |
| 14 | §13 | `discrepancy.resolve` is not marked dual-control though DM-08 enforces requester ≠ approver on the row, and **a write-off with money attached needs its own permission** — "found it in the second carton" and "write off ₹1,860" are not the same power |
| 15 | §13 | Three hub powers DM-09 enforces and §13 does not enumerate: record a QC verdict, approve a stock adjustment, resolve a hub exception. §13's own scoping example is about QC ("approve QC for Kullu pieces under ₹5,000"), so the permission was intended and simply never written down |
| 16 | §09 | Add `CraftMerged` and `CraftSplit` to the catalogue topic's key events. DM-09 §12 consumes them and DM-10 §13 publishes them; the blueprint list is incomplete, DM-09 was right |
| 17 | §10, D-36 | **Collections have two owners** — SVC-05 and SVC-19, with D-36 putting them in Campaign's JSONB. DM-10 §11 splits them: SVC-05 owns identity, membership and words (`coll_`, `CollectionChanged`); SVC-19 owns featuring, schedules and themes and references `collection_id` |
| 18 | §13 | `catalogue.craft.restructure`, dual control. `craft.manage` covers a spelling correction and the irreversible retirement of an ID a decade of provenance cites; DM-10 enforces requester ≠ approver on the row |
| 19 | §10 | SVC-05's "GI metadata" is editorial content; the structured link from registration to craft lives in SVC-04, as DM-07 §07 built it |
| 20 | §10 | SVC-08's "sibling-set availability aggregates" → "sibling-set aggregate confidence, never a count". §05 already says "aggregate confidence"; DM-00 §12 rule 2 was right (DM-11 §04) |
| 21 | §13 | An `availability` permission group: `availability.reservation.force_release` (break-glass — §13's prose already names "force-releasing a stuck reservation") and `availability.rules.approve` |
| 22 | §09 | Add `PieceReadyReported` to the piece topic. DM-00 §07 and §16 name it as an event, DM-06 §08 records it, SVC-08 consumes it |
| 23 | §09 | Add `ReliabilityRecomputed` to the artisan topic. DM-05 publishes it; SVC-08 and SVC-11 consume it |
| 25 | §09 | Add `ConsignmentStatusChanged` to the batch topic, keyed by the `shipment_` display ID, carrying courier, AWB, normalised status, source, granularity and the status event's ID. Without it no service learns a courier delivered a parcel (DM-12 §07) |
| 24 | §12 | Reservation machine: `confirmed → released` on cancellation before fulfilment (DM-06 §03's `sold → listed` guard already requires an availability event), and two births in `confirmed` — F-16 rebind, F-03 substitution |
| 26 | §09 | Add `CorporateOrderDelivered` and `CorporateOrderCancelled` to the corporate topic, keyed by `corpord_`. Without the first, nothing tells DM-03 (4100, 5000 · 2000), DM-07 (`DeliveryConfirmed`) or ENG-05 (the payout clock) that a corporate order arrived (DM-13 §08) |
| 27 | §12 | Reservation machine: a third birth in `confirmed` — F-09's bulk commitment, held by a corporate order rather than a cart (DM-13 §07) |
| 28 | §13 | A corporate permission for approving balance-on-dispatch credit terms, dual control, as §18 already requires; DM-13 enforces requester ≠ approver on the row |
| 29 | §12 | Coupon redemption machine: `confirmed → released` on `OrderCancelled` (a captured order cancelled before fulfilment, including DM-12's late-capture refund), and a birth in `confirmed` for F-16's late capture naming the redemption a payment failure released — amendment 24's two shapes, for coupons (DM-14 §06) |
| 30 | §09 | Add `kalakar.platform.media.v1`, owner Media: AssetApproved · AssetRejected · AssetWithdrawn · AssetErased, keyed by `asset_`. Without it nothing tells DM-06 a photograph passed review or DM-07 that one was erased (DM-15 §11) |
| 31 | §13 | A `media` permission group: `media.review`, `media.withdraw`, `media.intake.approve` (dual control) — DM-15 enforces requester ≠ approver on the row for review and for rule versions |
| 32 | §10 | SVC-06's synonym dictionaries, transliteration maps and ranking configuration are authored in the repository and released as a whole; the index holds them as analysed by a release, never as their only copy (DM-15 §13) |
| 33 | §24 | Name OpenSearch among the integration stores run in containers, as §06 and §21 already imply |
| 34 | §09 | Add `HelpArticlePublished` and `HelpArticleWithdrawn` to `kalakar.platform.support.v1`, keyed by `article_`, carrying locale and version. Without them Search's help-article index cannot catch up after a rebuild (DM-16 §11, closing DM-15 open item 6) |
| 35 | §13 | A `notification` group (`rules.approve`, `template.approve`, both dual control) and a `support` group (`ticket.handle`, `conversation.read`, `grievance.handle`, `sla.approve` and `article.publish`, the last two dual control). DM-16 enforces the dual-control ones on the document |
| 36 | §17 | A retention row for notification delivery records, which the schedule omits (DM-16 open item 3) |
| 37 | §09 | Add `TicketClosed` to `kalakar.platform.support.v1`, so that resolution rate and time to resolve can be computed (DM-17 §14, open item 7) |
| 38 | §13 | An `audit` permission group: `audit.disposal.request`, `audit.disposal.approve` (dual control), and three held by machines only — `audit.disposal.execute`, `audit.day.seal`, `audit.anchor.write` (DM-17 §11) |
| 39 | §17 | A retention row for audit records of non-financial actions, so that the `standard` class has a figure; until then no month of audit records can be disposed of (DM-17 §09, §10) |
| 40 | §09 | Commission events on a topic, so that made-to-order stock posture and its promise can be measured (DM-17 open item 6). **Now specified by DM-18 §12:** `kalakar.demand.commission.v1`, owner ENG-06, six events keyed by `comm_` |
| 41 | §10, §13 | Name SVC-18's anchor index, disposal approvals and kept leaves as immutable, backing DM-00 2.2 §11's three argued extensions |
| 42 | §09 | The artisan topic's key events become DM-05's six: `ArtisanVerified` · `ArtisanStatusChanged` · `PayoutRateChanged` · `AgreementSigned` · `PublicProfileChanged` · `ReliabilityRecomputed`. Registration and rejection are applicant states nobody outside SVC-02 reads; consent is SVC-20's, on the privacy topic (DM-18 §13) |
| 43 | §09 | The payment topic drops `PaymentAuthorised` and `RefundInitiated`, which nobody publishes or needs, and lists `InvoiceIssued` and `CreditNoteIssued`, which §15 posts on (DM-18 §13) |
| 44 | §09 | The payout topic's `ReserveThresholdBreached` becomes `ReserveShortfallForecast` — the forward-ratio alert §15 describes, fourteen days out — and `PostingRecorded` is added (DM-18 §13) |
| 45 | §09 | Add `OrderClosed` to the order topic: the return window is over. DM-01 starts the vault's operational clock on it and ENG-01 completes its saga on it; today DM-12 closes an order by its own sweep and tells nobody (DM-18 §06, §13) |
| 46 | §26, D-23 | Reconcile the phases: D-23 ships simple personalisation in Phase 1 on ENG-06; §26 lists "Commission Engine and custom builds" under Phase 2. DM-18 follows the decision — personalisation on, full commissioning switched off by kill-switch with D-23's sentence as the reason (DM-18 §11) |
| 47 | §13 | An `engine` permission group: approving a rule version on any engine's rule set (dual control, the approver never the author), resolving an exception-queue entry, and accepting a quote or deciding a revision on a corporate order's behalf. The kill-switches use §21's existing `flags.edit` (DM-18 §14) |
| 48 | §12 | Add the commission machine: `requested → quoted → accepted → in_production → completed`, any open state → `closed` with a reason, personalisation born `accepted` (DM-18 §11) |
| 49 | §17 | Retention rows for engine process state and for ENG-04's computed-promise audit; nothing is deleted until they exist (DM-18 open item 8) |
| 50 | §09, §11 | "Every service writes its own audit event" — and every engine. An engine whose rules a person approves has an outbox for that audit event even if it owns no topic (DM-18 §03, DM-00 2.3 §15) |
| **51** | §09 | **Applied in revision 1.2.** The payout topic's keys, which 1.1 left to DM-03: `ReserveShortfallForecast` keyed by the first payout in the forecast window the reserve would not cover (`po_`); `PostingRecorded` by the display ID of the aggregate whose event the posting records (any registered prefix), not `po_` (DM-03 v1.1 §11) |
| **52** | §09 | **Applied in revision 1.2.** The batch topic carries `ConsignmentStatusChanged`, keyed by the consignment owner's `shipment_` or `corpord_` (DM-08 v1.1 §12; amendment 25 named the event, this names the key's two forms) |
| **53** | §09 | **Applied in revision 1.2.** The privacy topic's five events are keyed by `principal_`, registered in DM-00 2.4 §06 (DM-01 v1.1 §13; DM-18 §13 named the principal as key without a form) |

**Carried by DM-01 v1.1 (November 2026):** its `processed_event`, outbox exception, partition
names and Gate 4; the `principal_` key; the consumer lists (− SVC-18, + SVC-07); §01's media
owner; the free-text and `user_agent` classes; the grants for SVC-01, SVC-15, SVC-17 and ENG-06;
the suppression command before the shred; the buyer `lifecycle` and artisan marketing purposes
(plus social media and third-party reuse, which §17 also names); consuming `OrderClosed`.
**Not carried:** the `pseudonymous` class and `_pid` mint — DM-00 2.2 §14 says "one key per
purpose", DM-01's keys are one per `(principal, retention class)` and its tombstone is unique
on that pair, and nothing consumes a `_pid` yet; DM-01 open item 3 waits for DM-00 to decide.
Every DM-01 item below is struck accordingly; read the list as applying to the others.

**Carried by the October 2026 batch — DM-03, DM-04, DM-08, DM-09 v1.1.** Every item below that
names one of those four documents is carried, including their `processed_event`, outbox, Gate 4
and consumer-list errata, DM-08's consignment owner, re-ship prose and `PieceReadyReported`,
DM-09's lot commitment and `photo_asset_id`, DM-04's `buyer_po_reference` (renamed from the
existing `po_reference`), and DM-03's keys, made-to-order advance and posting consumptions. Read
the list below as applying to the other documents only.

**Carried by DM-09 v1.2 (November 2026):** the ledger's key (DM-00 2.5 §11 — below, "DM-09
again, a decision", is carried), its months to December 2027 by one function, the guards' decline,
and the executed migration. **Raised by DM-09 v1.2, held:** the same hand-typed horizon in
~~**DM-04** `gateway_event`~~ (carried by DM-04 v1.2), ~~**DM-08** `tracking_event`~~ (carried by DM-08 v1.2), **DM-02** `auth_event`, **DM-01**
`detokenisation_log` (banner, items 1–4); three DM-09 listings dropping lines with no ellipsis (§7,
inherited, for its next revision).

**Raised by the batch, held for the documents' next revisions:** **DM-13**: `supply_commitment`
cites the `commit` movement it caused, and SVC-14 makes the hold by command at earmarking (DM-09
v1.1 supplies the movement; DM-13 open item 3 closes on its side) · **DM-09 again, a decision**:
`stock_movement_pk` is `(occurred_at, stock_movement_id)` with `occurred_at` defaulting to
`clock_timestamp()` — the shape 1.6 removed from `processed_event` — so a retried movement without
an explicit instant posts twice; the likely repair is partitioning by the movement's UUIDv7, a
partition-key change to a seven-year ledger, recorded in DM-09 §15 rather than made ·
**Blueprint §15**: `QCPassed`, `ReturnReceived` and `PayoutRateChanged` name SVC-13 as a consumer
and have no posting rule (DM-03 open item 4).

**Carried by DM-06 v1.1 (November 2026):** its `processed_event` (`topic` column kept, DM-00's
verbatim form), outbox audit exception, seven events (`PieceReadyReported` published) keyed by
aggregate, the naming block over both evidence tables and the sixteen numbered supersession
clones, Gate 4, the commissioned piece (created on ENG-06's command, one per unit, never offered,
with the `documented → in_fulfilment` path the matrix lacked), the availability mirror applied,
skipped or held by DM-11's per-piece number (T-06.13 `availability_event_held`), Media's approval
required to list (`AssetApproved`/`AssetWithdrawn`/`AssetErased` consumed), `ListingPublished`
declared, and DM-18 §13's consumers (− SVC-05, SVC-06 on `PieceListed`; + SVC-16). Open item 3
closed. **Raised, held:** DM-06 open item 6 — the display ID's full form (§7); open item 7 — the
gap alert's figure (Operations). **DM-18 §06, a check:** ENG-01's forward path after
`await_commission_completion` must command SVC-03's `documented → in_fulfilment` for a
commissioned piece — the transition did not exist when DM-18 was written. **Not carried:** DM-17
open item 12 (which fields DM-06's piece events carry) — a payload question for DM-17 to ask and
DM-18 §13's catalogue to answer. Every DM-06 item in the list below is carried; read it as
applying to the others.

**Carried by DM-13 v1.1 (November 2026):** `processed_event` to December 2027 (generated, granted
per partition), the outbox audit exception with the event-type, aggregate-type and order-keying
CHECKs declining it, whole-ID keys beginning 0–7 on the outbox, `account_ref`, `quote_ref` and
`corporate_order_ref`, `quote_version.volume_tier_rule_version_id` (DM-14 §08), the earmark's
`commit_movement_id` (NOT NULL) and `release_movement_id` citing DM-09 1.1's movements (open item 3
closed), `corporate_order_confirmed_before_deadline` (DM-18 open item 13's edge, decided: refused),
`plan_line_commission_is_v7` (the UUID, per DM-00 §09), DM-18 §13's consumer lists (+ SVC-16 on the
three order events), DM-08 1.1's corporate consignment acknowledged, Gate 4 widened, and five lost
listings restored. **Raised, held:** **DM-15 §11 · DM-18 §13** — − SVC-14 on `AssetErased`
(declined: its references are kept as evidence and no write follows); **DM-12 §04** —
`allocation.commission_ref` holds the `comm_` display ID where DM-00 §09 says a cross-service
reference is the UUID (DM-13 holds the UUID); DM-12's next revision or DM-00 decides. Every DM-13
item in the list below is carried; read it as applying to the others.

**Carried by DM-16 v1.1 (November 2026):** the outbox audit exception in `outboxFor`, so in both
outboxes, with the event and aggregate vocabularies declining it; `CROCK` 0–7; `TicketClosed`
published on the support topic (amendment 37); the five commission events consumed by SVC-15;
`processed_event_topic_consumed` in both databases; DM-18 §13's consumers (+ SVC-16 on all ten
events); open items 4–6 closed by DM-01 v1.1; DM-15 1.1's `support_attachment` acknowledged. Its
open items 1–3, 7, 8 are unchanged. Every DM-16 item in the list below is carried.

**Carried by DM-15 v1.1 (November 2026):** the outbox audit exception with the event and
aggregate vocabularies declining it; `CROCK` 0–7 for every key and principal; DM-16's
`support_attachment` usage (subject `ticket`); `processed_event_topic_consumed`; the help-article
template on `kalakar.platform.support.v1` (open item 6 closed by DM-16 §11); DM-18 §13's
consumers (− SVC-14 on `AssetErased`, per DM-13 1.1; SVC-15 declined `AssetRejected`). Its open
items 1–5, 7, 8 are unchanged. Every DM-15 item in the list below is carried.

**Carried by DM-14 v1.1 (November 2026):** `processed_event` to December 2027 (the factory's end
moved; parent grants unchanged) with `processed_event_topic_consumed` naming the payment, order
and media topics; the outbox audit exception, with the event-vocabulary and coupon-keying CHECKs
declining the audit topic; whole-ID keys beginning 0–7 on `coupon_ref`, `theme_ref`, a
simulation's worst item and the outbox; DM-18 §13's consumer lists (− SVC-16 on the four coupon
events, − SVC-18 on `RedemptionConfirmed`); the media topic consumed — `AssetApproved` for the
banner usage, `AssetWithdrawn`, `AssetErased` — into T-14.16 `banner_asset`, with scheduling
refused unless Media approved that image for that banner (`KLK.BANNER_IMAGE_NOT_APPROVED`);
Gate 4 widened; and the DM-13, DM-04 and DM-12 errata DM-14 raised acknowledged as carried.
**Raised, held:** **DM-10 §13 · DM-18 §13** — − SVC-19 on `CollectionChanged` (declined: a
retired collection's feature is omitted at read). **Not carried:** DM-14 open item 5, the flags
primitive — DM-00's question (§12b "DM-00"). Every DM-14 item in the list below is carried;
read it as applying to the others.

**Carried by DM-12 v1.1 (November 2026):** `processed_event` to December 2027 (DM-00 §15's
primitive verbatim, grants only — DM-07 and DM-11 added per-partition guards the primitive does not
have, and DM-12's N08 counts eight triggers), the outbox audit exception with the event-type and
keying CHECKs declining it, whole-ID keys beginning 0–7 on the outbox, `order_ref` and
`shipment_ref`, **`OrderClosed` published** (amendment 45 — DM-18 open item 9 closes from DM-12's
side), the commission line (no listing, one unit, an allocation naming its `comm_` with no
reservation and its piece bound once by `CommissionAccepted`), personalisation options (fixed
choices on a piece line), a commissioned object returnable only for damage, `order_promise`'s
`promise_computation_id` (NOT NULL, unique) and `promise_confidence_bp` with `engine_rule_ref` as
`promise.policy@n` (open item 2 closed), `ORDER.COMMISSION_OVERRUN_REFUND`, DM-18 §13's consumer
lists (`ReturnRequested` − SVC-17), `PaymentFailed` consumed, `OrderCancelled` carrying
`coupon_redemption_id`, and Gate 4 widened. **Raised, held:** **DM-18 §13** — + SVC-09 on
`CommissionAccepted`; − SVC-09 on `PiecesReserved`, `ReservationExpired`, `ReservationReleased`
(DM-11 §10's list with them); **DM-18 §06** — on a late capture for a coupon order,
`confirm_reservations` asks SVC-19 to re-bind before SVC-09 records `paid`; **DM-12 open item 5** —
whether a personalised listed piece returns like a commission or like a listing (Product). Every
DM-12 item in the list below is carried; read it as applying to the others.

**Carried by DM-11 v1.1 (November 2026):** the outbox audit exception with the event-type and
reservation-keying CHECKs declining it, whole-ID keys beginning 0–7, `processed_event` to December
2027 with every partition guarded `ALWAYS`, the `corporate_commitment` origin (amendment 27 — no
cart, a corporate order, the advance's intent, no consumer order, never village-held, released on
`CorporateOrderCancelled`, consumed by a new `availability.corporate_release` group), the
transfer CHECK repaired, `ReservationConfirmed` + SVC-14, `ConfidenceChanged` − ENG-04, open item 5
closed (ENG-06), Gate 4 widened. Its open items 1–4 are unchanged.

**Carried by DM-10 v1.1 (November 2026):** the outbox audit exception in DM-00 §23's document
form, the two vocabulary clauses declining its question, every outbox key's first symbol 0–7
(`KEY26`), and DM-18 §13's catalogue consumers (− SVC-16 on `ListingPublished` and
`ListingUpdated`; − ENG-03 on `CraftUpdated`). Its open items 1–5 are unchanged.

**Carried by DM-07 v1.1 (November 2026):** its `processed_event` (1.6 form, seventeen guarded
months — v1.0's had run out), the order topic and the artisan topic named correctly and held by
`processed_event_topic_consumed`, the outbox audit exception, `outbox_event_type` and a full-key
`outbox_aggregate`, the naming block over the sixteen numbered supersession clones (Gate 4 found
nineteen generated names), a display ID whose first symbol is 0–7, `MakingRecorded` derived from
`AssetApproved`, T-07.10 `withheld_asset` for `AssetWithdrawn`/`AssetErased`, and DM-18 §13's
consumers (− SVC-18 on both events, − SVC-06; + `CorporateOrderDelivered`). **Raised, held:**
DM-07 open item 7 — `provenance_event_type.source_event_type` holds one upstream event and three
types have two (a later DM-07 revision). Every DM-07 item in the list below is carried; read it
as applying to the others.

**Raised by DM-01 v1.1, held:** **DM-00**: decide the `_pid` key — one key per `(principal,
purpose)` (a purpose column in the DEK's and the tombstone's scope keys) or one key with one
derivation per purpose (a wording change to 2.2 §14) — then DM-01 seeds the class · **DM-00
again**: the §21 flag-table primitive, still not written (2.4 was kept minimal).

**Carried by DM-02 v1.1 (November 2026):** its `processed_event` (consuming `ArtisanVerified`),
outbox audit exception and `user_` key (`outbox_key_form`), the naming block over `auth_event`,
Gate 4 (which also renamed `permission_group_matches_key`), and DM-18 §13's consumer list (− SVC-18
on all six). Open items 2 and 3 closed by blueprint 1.1 (amendments 2, 5). **Raised by DM-02 v1.1,
held:** **DM-00**: `auth_event` is append-only, absent from §11's register, and partitioned by a
`clock_timestamp()` default inside its key — decide it with DM-09's `stock_movement` (DM-02 open
item 5).

**Carried by DM-05 v1.1 (November 2026):** its `processed_event`, outbox audit exception (the rule
was closed, not exempt) and `artisan_` key, the naming block over `payout_rate` (with the UNIQUE on
a hash parent — 48 generated names), Gate 4, DM-18 §13's consumers (− SVC-18 on three; + SVC-11,
SVC-08, SVC-16, SVC-06; − the promise engine), and **open item 1 closed**: `CraftMerged`/`CraftSplit`
consumed, the retirement recorded on `artisan_craft` (`craft_retired_at`, `craft_retired_event_id`,
two one-directional CHECKs, `KLK.CRAFT_RETIREMENT_FINAL`), and `payout_rate_craft_live` refusing
`KLK.RATE_ON_RETIRED_CRAFT`. **Raised, held:** DM-05 open item 4 — DM-18 §13 offers SVC-02
`AssetApproved`/`AssetErased` for a portrait, and no DM-05 column names an asset (Product). Every
item in the list below that names DM-05 is carried; read it as applying to the others.

**Errata held for the documents' next revisions (not blueprint):** ~~**DM-06, DM-07
ships a `processed_event` that does not deduplicate — replace with DM-00 1.6 §15's form; this
outranks the naming block**~~ · DM-04 §11 names "SVC-12 Order" (Order is SVC-09) and omits ENG-01 as a consumer
of `PaymentCaptured` and `PaymentFailed` · DM-05 §11's `ReliabilityRecomputed` consumers omit
SVC-08 · DM-06 §13's published table omits `PieceReadyReported`, and its availability consumer must
apply/skip/hold by DM-11's gapless per-piece sequence rather than merely refuse a decrease ·
DM-08 §12 lists SVC-08 as a `ClusterCalendarChanged` consumer, which DM-11 v1.0 does not consume
(DM-11 §10 says why) · ~~**DM-07 §10 names the order topic `kalakar.commerce.order.v1`; confirmed wrong by DM-12 — it is
`kalakar.demand.order.v1`, and DM-12's outbox refuses the other (E01)**~~ · DM-08 §10/§12: publish
`ConsignmentStatusChanged` (amendment 25), and correct the re-ship prose that its own
`consignment_shipment_uq` forbids · DM-06 §13's consumed-events
table lacks `ListingPublished` from `kalakar.demand.catalogue.v1`, which its own §03 matrix uses ·
~~DM-06, DM-07 still need DM-00 §11's partition-naming block~~ · DM-05 open item 1 (rates for a
retired craft) is advanced by DM-10 §07 and closed by a DM-05 revision consuming `CraftMerged`
and `CraftSplit` · ~~**DM-11 §05/§09: a fourth reservation origin `corporate_commitment`, born
confirmed, `holder_cart_id` null with a corporate order as holder (amendment 27)**~~ · DM-04 §06: the
invoice register needs `buyer_po_reference`, required on B2B, absent on B2C · DM-08 §10: the
consignment must be able to name a corporate dispatch (today `shipment_id` → SVC-09 only, ref
`^shipment_`), and `ConsignmentStatusChanged` be keyed by the owner's display ID · DM-09 §15 open
item 5 is answered by DM-13 §07 (each hamper is a packing record), and DM-09 needs a lot-commitment
movement so DM-13's earmark becomes a real commitment (DM-13 open item 3) · ~~**DM-13 §05:
`quote_version` needs a nullable `volume_tier_rule_version_id`, pinning the `campaign.volume_tiers`
version ENG-03 priced under (DM-14 §08)**~~ · DM-04 §11: add SVC-19 as a consumer of `PaymentCaptured`
and `PaymentFailed` · ~~DM-12 §04/F-16: a late capture's re-bind asks Campaign too; if the coupon's last
use has gone, the refund path runs · DM-12 §10: `OrderCancelled` should say whether it carries
`coupon_redemption_id` or Campaign resolves by order ID~~ · DM-00 open item (from DM-14 §13): blueprint
§21's per-service flag tables have no primitive; `kill_switch` is the first instance ·
**DM-09 §05: `qc_attempt.photo_asset_ref` is `text COLLATE "C"` marked "→ SVC-15"; it is a `uuid`
and its owner is SVC-07 (and §02's "Photographs · SVC-15, media")** · DM-01 §01: "Media assets are
SVC-14's problem" → SVC-07 · DM-01 §13: name SVC-07 as a consumer of `ConsentRecorded`,
`ConsentWithdrawn` and `ErasureCompleted` ("all services holding tokens" excludes the one holding a
person's face) · DM-05 §11: `PublicProfileChanged` consumers omit SVC-06 · ~~DM-06, DM-07,~~ DM-13,
~~DM-14~~: consume `kalakar.platform.media.v1` as DM-15 §11 lists; DM-06 requires an approved primary
asset to list · DM-15's own open items: 1 (templates never met OpenSearch; add
`artifacts.opensearch.org` to the build allowlist), 2 (`media.intake` v1, a launch prerequisite),
3 quarantine backstop expiry, 4 lag budget, 5 search-log retention (30 days provisional), 6 help
articles — **closed by DM-16 §11** (two events and a bulk export, amendment 34), 7 price/sold in
search, 8 gallery and encyclopedia images · **DM-01 §06/§11: a free-text token class for message
bodies (operational, not searchable), issued and detokenised by SVC-17; an `email` issue grant for
SVC-17's guest requesters; `phone` and `email` detokenise grants for SVC-15** (today SVC-15 holds
only `ip_address`, issue-only, which nothing uses) · **DM-01 §07: erasure execution records the
principal's suppression digests in SVC-15 by command before destroying the key, and does not
proceed until it succeeds** — until this lands an erased person's address is not suppressed ·
DM-01 §08: the purpose table lacks blueprint §17's buyer `lifecycle` and admits `marketing` for
buyers only, where §17 names it for artisans too · DM-08 §12, DM-09 §12, ~~DM-12 §10~~: drop SVC-17
from the consumers of `DiscrepancyRaised`, `StockAdjusted` and `ReturnRequested` · DM-15: a
`support_attachment` usage (internal, filed, subject a ticket) for a customer's photograph, and
§12's `help_article` template maintained by the two support-topic events · DM-16's own open
items: 1 `notification.delivery` v1 (launch prerequisite — no notification is queued until two
people approve one naming the six categories), 2 `support.sla` v1 and the grievance class's
minutes (DPDP programme and counsel), 3 delivery-record retention (amendment 36), 4 lifecycle
messages wait for DM-01's `lifecycle` purpose, 5 the vault token class and grants above, 6 the
suppression command in DM-01's erasure, 7 the assistant's offline evaluation suite (outside the
data model; the kill-switch stays off until it passes), 8 run against the production MongoDB
version once named (inherited from DM-10). **From DM-17:** every outbox
admits `AuditRecorded` on `kalakar.platform.audit.v1` as DM-00 2.2 §15 words it — the closed
ones (DM-01–03, 06, 07, 09, 10, 12–16) gain the exception, **DM-08 gains the topic rule it lacks**,
DM-04/05/11 confirm theirs · remove SVC-18 from the consumer lists of domain events in ~~DM-01 (four),
DM-02 (all six), DM-03 (all six)~~, DM-04 (`PaymentCaptured`, `CreditNoteIssued`), DM-05
(`ArtisanVerified`, `PayoutRateChanged`, `AgreementSigned`), ~~DM-07
(`VerificationReferenceMinted`, `ProvenanceRecorded`)~~ ~~and DM-14 (`RedemptionConfirmed`)~~ · DM-01:
issue grants to SVC-01 for `ip_address` and a new `user_agent` class, and a `pseudonymous` class
with the `_pid` mint · name SVC-16 as a consumer: DM-05 `ReliabilityRecomputed`; DM-06's piece
events; DM-09 `ItemReceived`, `QCPassed`, `ItemPacked`, `ItemDispatched`, `DamageRecorded`,
`ReorderPointBreached`; ~~DM-12's order events beyond `OrderPlaced`~~; DM-13's three corporate-order
events; DM-16's notification and ticket events · ~~DM-10: remove SVC-16 from `ListingPublished` and
`ListingUpdated`~~ · DM-15: zero-result searches (DM-17 open item 9) · DM-17's own open items: 1
the production ClickHouse version (F01–F03 become refusals), 2 retention for the `standard` class
(amendment 39), 3 volumes, 4 the seal-wait paging figure, 5 the reliability pass mark, 6
made-to-order posture (**closed by DM-17 v1.1**), 7 ticket resolution (amendment 37), 8 cluster health, 9 zero-result
searches, 10 craft-to-category roll-up, 11 buyer behavioural analytics, 12 which fields DM-06's
piece events carry.

**From DM-18** (its §15 is the full list; its §13 catalogue is the source of every consumer
change, and wherever this list and §13 disagree, §13 governs): ~~DM-17
`audit_action_service_format` admits `^(SVC|ENG)-[0-9]{2}$` and registers the engines' entity
types~~ · ~~DM-17: project the six commission events, closing its open item 6~~ — **both carried
by DM-17 v1.1** · ~~**DM-12: a commission line (an allocation with no reservation,
naming its `comm_`, its piece bound at acceptance, non-returnable except for damage),
personalisation options on the line, `order_promise` gains `promise_confidence_bp` and the
computation's ID with `engine_rule_ref` reading `promise.policy@n` (closing DM-12 open item 2),
and publish `OrderClosed` (amendment 45)**~~ — **carried by DM-12 v1.1** · DM-01: an issue grant on the free-text token class for
ENG-06's buyer brief; name the display form of a principal key; consume `OrderClosed` for the
operational clock · DM-03: name ENG-05 as consumer of `PayoutReleased` and `PayoutFailed`; declare
the events it consumes for postings (`DamageRecorded`, `StockReceived`, `StockIssued` among them);
name the keys of `ReserveShortfallForecast` and `PostingRecorded`; an advance of purpose
`made_to_order` is issued on ENG-06's command · DM-04 consumers: `PaymentCaptured` + ENG-01,
ENG-02, SVC-14, SVC-19; `PaymentFailed` + ENG-01, SVC-19; `RefundCompleted` + ENG-01, ENG-06
(supersedes the two DM-04 consumer errata above) · DM-05: `ArtisanVerified` + SVC-11;
`ReliabilityRecomputed` + SVC-08, SVC-16, − "the promise engine" · DM-06: piece creation in
`draft`, `with_artisan`, made-to-order, on ENG-06's command at acceptance; consumers as DM-18 §13
lists; − SVC-05, SVC-06 on `PieceListed` · ~~DM-07: − SVC-06 on `ProvenanceRecorded`~~ · DM-08: consume
`PieceReadyReported` to batch a made-to-order piece; − ENG-04 on `BatchDispatched` and
`ClusterCalendarChanged`; `BatchArrived` + SVC-09; `BatchReconciled` + SVC-12, − SVC-16 · DM-09:
− ENG-03 on four stock events (the corporate engine, ENG-02, was meant, and reads stock by command);
+ SVC-13 on `StockReceived`, `StockIssued`, `DamageRecorded`; + ENG-01 on `ItemDispatched` · ~~DM-10:
− ENG-03 on `CraftUpdated`~~ · ~~DM-11: open item 5 is answered by DM-18 §11, and it named ENG-05 where
ENG-06 was meant; `ReservationConfirmed` + SVC-14~~ · ~~DM-13: check the production-run line's
commission reference against `comm_`, and the escalation CHECK refuses an order confirmed on its
own deadline (DM-18 open item 13 — DM-13's executed DDL was not among DM-18's sources); + SVC-16 on
the three corporate-order events~~ (carried by DM-13 v1.1) · ~~DM-14: − SVC-16 on the four coupon events~~ · ~~DM-16: SVC-15
consumes five commission events; + SVC-16 on its notification and support events~~ (carried by DM-16 v1.1) · **DM-01…DM-17** (done for DM-01–09, 11–14, 17; DM-10 has no partitioned table; DM-12, DM-13 and
DM-14 have no foreign key to one, and the widened gate finds nothing):
**any foreign key to a partitioned table — rerun the widened Gate 4 (`[0-9]*` after the suffix) and
rename what it finds.** DM-18's own open items: 1 `pricing.bands` version 2 assigning DM-10's
crafts to §16's classes (**a launch prerequisite — no craft can be priced until it is approved**),
2 `fulfilment.policy` figures, 3 `corporate.workflow` figures, 4 `promise.policy` figures and the
confidence method, 5 `payout.timing` alert and retry figures plus amendment 6's threshold, 6
`commission.policy` figures and the agreement's advance-recovery terms, 7 the exception queue's
SLA, 8 retention of engine state (amendment 49), 9 `OrderClosed` (amendment 45), 10 DM-17's
registry, 11 the free-text token class, 12 the phase (amendment 46), 13 DM-13's DDL check.

Project bookkeeping lives in this file, never in the digest. One list is safer than two.

---

## 10 · CHARTERED ACCOUNTANT BUNDLE — still open; DM-12 and DM-13 touch it

Which statute sets the seven-year financial floor and when the clock starts · the exact invoice
trigger · HSN codes and rates · place of supply for a consumer with no registered address · the
invoice number format (DM-00 open item 3).

**DM-12 assembles invoice data** (blueprint §10) and holds the delivery address, so two of these
reach it directly: the invoice trigger, and place of supply. **Do not answer either.** Build so
the answer is a rule version or a single column's meaning rather than a migration, carry each as
a DM-12 open item naming the chartered accountant as what closes it, and cite this list.
DM-13 carries the B2B form as its open item 7: whether a B2B place of supply is the billing site's
state or the delivery site's is one column's meaning; both state codes are on the order.

---

## 11 · HOW TO DECIDE WITHOUT ASKING

This is the standing instruction that replaces the old scope-approval gate.

**Decide, state, flag.** Make the call yourself, write the reasoning into the document where a
reader will meet it, and list it in the step-2 block so I can see it. Where a call changes an
authoritative document, ship the change and record it — do not ask first.

**In order of preference when something is undecided:**

1. **The blueprint settles it** — even indirectly, even by an analogy stated elsewhere. Use it.
2. **An earlier DM document settled the same shape** — reuse the pattern and cite it.
3. **One reading is implementable and the other is not** — take the implementable one and record
   the discrepancy as a pending amendment. DM-00 §26 item 5 is the model.
4. **Genuinely open, and the document cannot proceed without it** — take the safe direction,
   build so that changing it later is a rule version rather than a migration, and carry it as an
   open item naming exactly what would close it.

**Never guess a value.** No placeholders, no "TBD", no invented figures, thresholds or statute
references. An unset threshold is an open item; an invented one is a defect that reads as fact.

**Never abbreviate to fit.** If a value does not fit a column, widen the column. A spec that
disagrees with its own DDL is worse than an ugly table.

**Push back in writing.** If something I have said is wrong — a value the blueprint does not
have, a design with a flaw, a contradiction between sources — say so plainly in the delivery
message and proceed with the correct version. This has caught real defects, including in my own
instructions.

**Every document ends with open items** — what it raises but cannot close, and what would close
each. Project bookkeeping does not go there; only things blocking that document.

---

## 12 · WHAT THE REISSUE AND THE ERRATA REVISIONS NEED

The series is complete. What is left is two kinds of work, and they are not the same kind. An
**errata revision** is a document revision under §4's method: its source edited, its schema
re-executed, its suite run to zero failures with the refusal audit, its PDF rendered, verified and
delivered, with a version bump and an amendment record — v1.0 → v1.1 for most. The **blueprint
reissue** is one edit of the authority, carrying §9's fifty amendments; it executes nothing, but
every amendment must land in the section it targets with the text the raising document gave it.
**Errata first, reissue second** — the reissue is safe to delay, and two of the errata lose facts
today. The reissue may run sooner if a session has nothing else it can do (§12c), never in the
middle of an errata revision.

**Ground rules for both.** DM-18 §13 is the event catalogue and governs every consumer list: where
§9's older errata and DM-18 §13 disagree, §13 is the later and the reconciled one. A revision
contradicts no other document; where it must, the other document gets an erratum in its own
§15/open items and here. A revision that needs DM-00 to change ships a DM-00 revision with it
(§13). **Never close an open item by inventing its figure** — §12c's items stay open until their
source speaks.

### 12a · The blueprint reissue, by section — **SHIPPED as revision 1.1**

Every row below landed in its section. Three were decided rather than transcribed, under §11, and
were named to the user: **amendment 1**'s sixty-eighth document is "an identifier and data-flow
companion" (the only source is handoff v2's parenthesis, §7); **amendment 8** states rework after
a minor QC failure as the expected path and a return from `rejected` as the exception, leaving the
reason-code and sibling-set consequences to their owners; **amendment 6**'s threshold is named as
Finance's figure with DM-03's default — every bulk release needs approval until one is set.
Amendment 46 is stated as an open decision in §26 and D-23, as this table required. Permission keys
§13 now lists but no raising document named (the hub, stock, batch, corporate and engine powers)
were named in `<group>.<action>` form; a document that names one differently corrects the
blueprint's illustrative list, not its own schema. Consequential edits so the blueprint does not
contradict itself: §03, SVC-20, Figure 7, F-17 and Phase 0 for 3; F-07's note for 5; §20's P1
list for 44.

Fifty amendments, each with a single home except three (41, 50 and 3/17 with a decision). Apply
them section by section, and quote the raising document's words where §9 gives them.

| Blueprint section | Amendments | What the section becomes |
|---|---|---|
| **§09 Event topics** | 9, 16, 22, 23, 25, 26, 30, 34, 37, 40, 42, 43, 44, 45, 50 | **Rewrite the topic map from DM-18 §13, which is the target text**: twenty topics, 106 events published and two proposed (`OrderClosed`, `TicketClosed`), each with its key prefix, producer and consumers. Add `kalakar.platform.media.v1` (30) and `kalakar.demand.commission.v1` (40). The "key events" columns become the catalogue's lists; artisan, payment, payout and order are rewritten (42–45). Add to the envelope prose that every service **and engine** writes its own audit event (50) |
| **§10 Services** | 7, 12, 13, 17, 19, 20, 32, 41 | Immutable stores named for SVC-03, SVC-04, SVC-18 (7, 12, 41); shipments split SVC-09 / SVC-11 (13); collections split SVC-05 / SVC-19 (17); SVC-05's GI metadata is editorial (19); SVC-08's aggregates are confidence, never a count (20); SVC-06's dictionaries live in the repository (32) |
| **§11 Engines** | 50 | Every engine has an outbox for its audit events. Read DM-18 §06–§11 against §11's six entries: the happy paths and compensations stand; DM-18 adds no step §11 lacks except ENG-01's wait on `OrderClosed` (45) |
| **§12 State machines** | 8, 24, 27, 29, 48 | Piece rework stated (8); the reservation machine's three `confirmed` births and `confirmed → released` (24, 27); the coupon redemption's mirror (29); the commission machine (48) |
| **§13 Access** | 2, 5, 6, 10, 11, 14, 15, 18, 21, 28, 31, 35, 38, 41, 47 | `machine_eligible` (2); two propagation speeds (5); the bulk-payout threshold named — **as a placeholder for Finance's figure, not a figure** (6); the partitioning sentence corrected to DM-00 §11's two shapes (11); permission groups `provenance`, `availability`, `media`, `notification`, `support`, `audit`, `engine` and the hub, catalogue, corporate and discrepancy powers (10, 14, 15, 18, 21, 28, 31, 35, 38, 47) |
| **§17 Privacy and retention** | 3, 4, 36, 39, 49 · and D-37 (3) | Per-`(principal, retention class)` keys (3, with D-37's wording); the suppression digest is not a blind index (4); retention rows for notification delivery records (36), non-financial audit (39) and engine state with ENG-04's promise audit (49). **The rows are named; their periods are the CA's and counsel's — see §12c** |
| **§24 Testing** | 33 | OpenSearch among the containerised integration stores |
| **§25 Document set** | 1 | 67 → 68 authored documents |
| **§26 Phases** · D-23 | 46 | Reconcile: either §26 moves simple personalisation and ENG-06 into Phase 1 as D-23 says, or D-23 is revised. **This is the one amendment that is a decision, not a correction** — the reissue states the conflict and D-23's position (which DM-18 implements) and leaves the choice to the owner |
| **D-36** | 17 | Collections are not wholly Campaign's JSONB: identity and membership are SVC-05's |

After the reissue, **every document's "pending amendment" references stay as they are** — they
cite the amendment number, and the reissued blueprint's amendment record maps numbers to text.
Ship the reissue with its own amendment record listing 1–50 and the document that raised each.

### 12b · The errata revisions, by severity

Five tiers. Within a tier, take the documents in the order given. **Three or four documents per
session**, at the user's request (October 2026) — each through the full method and delivered
before the next is opened. Every revision
carries **all** of its errata from every tier at once — the tiers order the documents, not the
edits — so a document is opened once. Each document's full list is §9's errata paragraph plus
DM-18 §15's row for it.

**Tier 1 — facts lost today.**
1. **DM-01 … DM-09: `processed_event` that does not deduplicate.** Replace with DM-00 1.6 §15's
   form — `PARTITION BY RANGE (event_id)`, the event's own UUIDv7 time, primary key
   `(consumer_group, event_id)`, a v7 CHECK — with the naming block. The shipped form puts a
   `clock_timestamp()` default inside the primary key, so a redelivery never conflicts and is
   applied twice; in a consumer that posts money, that is a second posting. ~~**Start with DM-03** (money), then DM-04, DM-01, DM-02, DM-05,~~
   ~~DM-06, DM-07, DM-08, DM-09~~. **DM-03, DM-04, DM-08, DM-09 shipped as v1.1** (October 2026);
   **DM-01, DM-02, DM-05, DM-06 and DM-07 shipped as v1.1** (November 2026). **Tier 1's first item
   is closed.**
2. **The outbox that cannot emit `AuditRecorded`.** ~~DM-01, 02, 06, 07, 10, 11, 12, 13, 14, 15, 16~~ gain DM-00
   2.2 §15's exception on their topic rule; ~~DM-05~~ (it had none — carried by its v1.1) ~~and DM-11
   confirm theirs~~ — **DM-11 had none either; carried by DM-11 v1.1** — **check the file**
   (DM-12 and DM-13 are closed too, by `grep`):
   DM-04 was listed as confirming and had none (§7). ~~DM-03, DM-09 gain it; DM-08 gains the
   topic rule it lacks; DM-04 confirms~~ — **carried by their v1.1**. ~~**DM-17's `audit_action_service_format` admits `ENG-`** and registers
   the engines' entity types — do DM-17 first in this tier~~ — **shipped as DM-17 v1.1**, with
   its commission projection (Tier 4/open item 6) carried in the same revision. Folding these into the Tier-1 revision of DM-01…09 is
   right; ~~DM-10~~ (**shipped as DM-10 v1.1**), ~~DM-12~~ (**shipped as DM-12 v1.1**), ~~DM-13~~ (**shipped as DM-13 v1.1**), ~~DM-14~~ (**shipped as DM-14 v1.1**), ~~DM-15~~ (**shipped as DM-15 v1.1**), ~~DM-16~~ (**shipped as DM-16 v1.1**) took it
   as their Tier-1 change.

3. **Months that have already run out (v31).** ~~DM-09 `stock_movement`~~ (**shipped as DM-09
   v1.2**); ~~DM-04 `gateway_event`~~ (**shipped as DM-04 v1.2**); ~~DM-08 `tracking_event`~~ (**shipped as DM-08 v1.2**); **, DM-02 `auth_event`, DM-01
   `detokenisation_log`** — hand-typed partitions ending September/October 2026, no DEFAULT, no
   month function. Each takes DM-09 v1.2's `add_<table>_month` form. Found by executing, not by grep.

**Tier 2 — money and promises that have no trigger.**
- ~~**DM-12**: publish `OrderClosed` (45); the commission line; personalisation options;
  `order_promise.promise_confidence_bp` and the computation's ID, `engine_rule_ref` as
  `promise.policy@n`; `OrderCancelled`'s coupon field; F-16's re-bind asks Campaign.~~
  **Shipped in DM-12 v1.1**; F-16's ordering is now a DM-18 §06 erratum (§9).
- ~~**DM-08**: publish `ConsignmentStatusChanged` keyed by the owner's display ID (25); the
  consignment names a corporate dispatch; correct the re-ship prose; consume `PieceReadyReported`.~~
  **Shipped in DM-08 v1.1.**
- ~~**DM-11**: the `corporate_commitment` origin (27); `ReservationConfirmed` + SVC-14; open item 5
  answered, ENG-05 → ENG-06. **And a Tier-1 fact found in November: its `processed_event` has
  partitions to December 2026 only** (§7).~~ **Shipped in DM-11 v1.1.** ~~**DM-12's `processed_event`
  ends December 2026 too**~~ (**shipped in DM-12 v1.1**); ~~**DM-13's ends December 2026 (typed by
  hand)**~~ (**shipped in DM-13 v1.1**); ~~**DM-14's ends June 2027.**~~ (**shipped in DM-14 v1.1**)
- ~~**DM-09**: the lot-commitment movement (DM-13 open item 3); `photo_asset_ref` → `uuid`, owner
  SVC-07.~~ **Shipped in DM-09 v1.1.** DM-13 now owes the citation (§9).
- ~~**DM-04**: `buyer_po_reference` on the invoice register; DM-18 §15's consumer lists; "SVC-12
  Order" → SVC-09.~~ **Shipped in DM-04 v1.1.**
- ~~**DM-13**: `quote_version.volume_tier_rule_version_id`; the production-run line's `comm_`
  check; the escalation CHECK refusing an order confirmed on its own deadline; **and its
  `processed_event` months, which end December 2026** (banner).~~ **Shipped in DM-13 v1.1.**
- ~~**DM-03**: the posting consumptions declared; keys of `ReserveShortfallForecast` and
  `PostingRecorded`; the `made_to_order` advance on ENG-06's command; ENG-05 named.~~ **Shipped in
  DM-03 v1.1**; the keys are amendment 51.
- ~~**DM-06**: piece creation at commission acceptance; the availability consumer applies, skips or
  holds by DM-11's per-piece sequence.~~ **Shipped in DM-06 v1.1**, with the path to fulfilment
  the matrix lacked (§7).

**Tier 3 — names and gates.**
- **~~DM-01, DM-02, DM-05, DM-06, DM-07: DM-00 §11's partition-naming block~~**, and **every document DM-01…DM-17 with a
  foreign key to a partitioned table: rerun Gate 4 with the widened pattern** and rename what
  it finds (DM-18 §14). Carried with each document's Tier-1 or Tier-2 revision where it has one.
- ~~DM-07 §10's order-topic name (`kalakar.demand.order.v1`).~~ Carried by DM-07 v1.1, with the
  artisan topic's name, which no list carried.

**Tier 4 — consumer lists.** DM-18 §13 settles every list. A document whose only errata are
consumer lists (~~DM-10, DM-14~~ and, after Tier 1, ~~DM-15 and DM-16~~ for theirs — carried in their v1.1) may be revised as a
batch in one session — prose and the §-tables only, no DDL, so no suite run beyond the existing
one confirming nothing moved. Remove every SVC-18 entry on a domain event (DM-17 §03); add SVC-16
exactly where DM-17 projects.

**Tier 5 — privacy grants and vault classes (DM-01).** ~~The free-text token class (operational,
not searchable) with grants for SVC-17 and ENG-06; `email` issue for SVC-17's guest requesters;
`phone`/`email` detokenise for SVC-15; `ip_address` and `user_agent` issue for SVC-01;~~ the
`pseudonymous` class with `_pid` (**held for DM-00**, §9); ~~SVC-07 named on consent and erasure events; **erasure records
suppression digests in SVC-15 by command before destroying the key**; buyer `lifecycle` and
artisan `marketing` purposes; consume `OrderClosed`~~ — **carried by DM-01 v1.1**. DM-01 is opened in Tier 1 for its dedup and
outbox — **carry Tier 5 in that same revision if it fits the session**; it is listed last only
because nothing is lost while it waits except features not yet switched on (commissions are
off until Phase 2; lifecycle messages wait regardless).

**DM-00.** Its next revision is the lightest: blueprint §21's per-service flag tables have no
primitive and `kill_switch` (DM-14, DM-18) is the precedent; and whatever an errata revision
finds. Do not open DM-00 for its own sake.

### 12c · Open items still waiting on a source

**Added by the reissue:** the owner's choice on amendment 46 (Product, below) is now stated in the
blueprint as an open decision, not a pending amendment; amendment 1's companion document has no
author or contents beyond its name.

None of these can be closed by a revision; each needs the named source to speak. When one does,
the closing is a rule version or a single column's meaning (§11 rule 4), and the document that
carries it takes the change at its next revision.

| Source | Items |
|---|---|
| **Chartered accountant** | §10's bundle: the statute and start of the seven-year floor; the invoice trigger (DM-12); HSN codes and rates; place of supply for a consumer with no registered address (DM-12) and B2B billing-vs-delivery state (DM-13 open item 7); the invoice number format (DM-00 open item 3). With DPDP counsel: retention periods for amendments 36, 39, 49 |
| **DM-00 §26** | Items 2, 3, 5, 6 as DM-00 lists them |
| **Operations** | DM-06 open item 7 (how long a held availability event may wait before someone is paged); DM-18 open items 2, 3, 4, 7 (fulfilment, corporate and promise figures; the exception-queue SLA); DM-15 3, 4 (quarantine backstop, lag budget); DM-17 3, 4, 5, 8 (volumes, seal-wait paging, reliability pass mark, cluster health) |
| **Finance** | DM-18 open item 5 and amendment 6's bulk-payout threshold |
| **Business owner + second approver** | **DM-18 open item 1 — `pricing.bands` v2, crafts to classes. A launch prerequisite: nothing is priced until it is approved.** DM-15 2 (`media.intake` v1) and DM-16 1 (`notification.delivery` v1) are the other two launch prerequisites of this kind |
| **Counsel** | DM-18 open item 6's advance-recovery terms; DM-16 2 (`support.sla` and grievance minutes, with the DPDP programme) |
| **Product** | DM-12 5 (whether a personalised piece returns like a listed one); DM-15 7, 8 (price/sold in search; gallery images); DM-17 9, 10, 11 (zero-result searches, craft roll-up, buyer behaviour); DM-18 12 (the phase, amendment 46) |
| **A named production version** | DM-17 1 (ClickHouse — F01–F03 become refusals); DM-16 8 and DM-10's MongoDB; DM-15 1 (OpenSearch — add `artifacts.opensearch.org` to the build allowlist) |
| **Outside the data model** | DM-16 7 (the assistant's offline evaluation suite) |
| **DM-00, then DM-01** | DM-01 3 (the `_pid` key: per purpose or per derivation) |
| **An errata revision (§12b)** | DM-07 7 (the upstream-event mapping); ~~DM-17 6~~ (closed by DM-17 v1.1), DM-17 7 (amendment 37 — DM-16 v1.1 publishes `TicketClosed`; DM-17 projects it), 12 (DM-06's piece-event fields — not carried by DM-06 v1.1, §9); DM-06 6 (the display ID's full form); ~~DM-06 3~~ (closed by DM-06 v1.1); DM-18 ~~9~~ (closed from DM-12's side by DM-12 v1.1, which publishes `OrderClosed`), 10, ~~11~~, ~~13~~ (closed by DM-13 v1.1); ~~DM-16 4, 5, 6~~ (DM-18 11 and DM-16 4–6 closed from DM-01's side by DM-01 v1.1 — the free-text class, the grants, the `lifecycle` purpose and the suppression command now exist; DM-16 and DM-18 cite them at their next revisions); ~~DM-09 5~~ (closed by DM-09 v1.1 citing DM-13 §07); ~~DM-08 5~~ (closed by DM-08 v1.1 citing DM-18 §11); ~~DM-05 1~~ (closed by DM-05 v1.1, consuming `CraftMerged`/`CraftSplit`); ~~DM-11 5~~ (closed by DM-11 v1.1, answered by DM-18 §11) |

**Three launch prerequisites, all rule versions waiting on two people:** `pricing.bands` v2,
`media.intake` v1, `notification.delivery` v1. None needs a revision. Name them in every delivery
message until they are approved.

---

## 13 · FINAL DELIVERABLE — the next handoff

After delivering an errata revision's files (or the reissued blueprint), plus any DM-00
revision, write **`KALAKAR_HANDOFF_v34.md`** (then v35, and so on): this same file, updated, so
the next chat can start cold. Change exactly these things and leave the rest intact:

1. **The banner at the top** → what remains after this session, in §12b's order. When the last
   errata revision and the reissue have shipped, the banner says the data model is closed and
   names only §12c's open items and the three launch prerequisites.
2. **§2's delivered table** → update the revised document's row (its new version, page, table
   and assertion counts) — a revision replaces its row, it does not add one. Update the totals
   line.
3. **§2's remaining list and §12b** → strike what shipped. Strike, do not delete, in §12b, so the
   tier order stays readable.
4. **§7** → add any new finding, written as a story with the failure it produced. Only real
   ones; do not pad.
5. **§8** → add any genuinely new pattern.
6. **§9** → remove the errata the revision carried; add any it raised. After the reissue, mark
   the amendment table "applied in blueprint reissue n" rather than deleting it — later
   documents cite the numbers.
7. **§12** → keep §12a until the reissue ships; move any open item §12c lists to "closed by …"
   when its source speaks and a revision carries it.
8. **The version number** in the title, and any "v32"/"v33" reference in the text — and §3's
   DM-00 revision line, which v12 left two revisions stale.

**If a revision could not be finished in the session,** §4a applies: write the next handoff with
the banner still pointing at it, and §12b carrying what you learned.

**If a DM-00 revision was needed, it ships too** — the revised source, its PDF, and a reissued
`DM-00_DIGEST.md`, which the digest's own header requires in the same change. That adds three
files per revision, and it is not scope creep: DM-00 §11 says a table claiming append-only status
and absent from its register is a defect, so a document that adds one cannot ship alone.

Present it alongside the other files. Keep the voice and structure identical — this file is the
only thing standing between one chat and the next.
