# KALAKAR — DATA MODEL SERIES · HANDOFF v35

## Data model closed.

All eighteen data-model documents and DM-00 2.5 are current. Every revision DM-00 2.5 raised has been
carried, and both outages (DM-02's `auth_event`, DM-01's `detokenisation_log`) are fixed. Session of
19 November 2026 (v34 → v35). `KALAKAR_REFERENCE_v33.md` stays on the laptop as the lookup reference:
grep it, never read it whole.

## 1 · State on 19 November 2026

| Doc | Version | Pages | Tables | Assertions |
|---|---|---|---|---|
| DM-00 Foundations & Conventions | 2.5 | 89 | — | 14 (switch primitive) |
| DM-01 Privacy Vault | **1.2** | 44 | 22 | 92 |
| DM-02 Identity & Access | **1.2** | 36 | 21 | 88 (+V00–V09 migration) |
| DM-03 Ledger & Payout | 1.1 | 24 | 13 | 64 |
| DM-04 Payment & Invoicing | 1.2 | 20 | 12 | 64 |
| DM-05 Artisan | **1.2** | 23 | 11 | 84 |
| DM-06 Piece & Sibling Sets | 1.1 | 43 | 13 | 214 |
| DM-07 Provenance | 1.1 | 46 | 10 | 212 |
| DM-08 Batch & Logistics | 1.2 | 46 | 16 | 176 |
| DM-09 Hub Operations & Stock | 1.2 | 43 | 15 | 175 (+9 migration) |
| DM-10 Catalogue & Craft Taxonomy | 1.1 | 50 | 13 | 179 |
| DM-11 Availability & Reservation | 1.1 | 36 | 12 | 202 |
| DM-12 Order | 1.2 | 31 | 15 | 239 |
| DM-13 Corporate | 1.1 | 37 | 21 | 385 |
| DM-14 Campaign & Merchandising | **1.2** | 34 | 16 | 361 |
| DM-15 Media & Search | 1.1 | 47 | 8 + 6 templates | 304 |
| DM-16 Notification & Support | **1.2** | 51 | 20 | 575 |
| DM-17 Audit & Analytics | 1.2 | 46 | 8 + 13 ClickHouse | 307 |
| DM-18 Engines & Event Catalogue | **1.2** | 64 | 53 | 488 |
| **Total (18 suites, excl. DM-00's 14 and the migrations)** | | **810** | **312 + 6** | **4,209** |

Blueprint 1.2 (73 pp) and DM-00 2.5 (89 pp) are current. Each `DM-nn\` holds only its current `v1.x\`.
This session's scripts are in `_revision_tools\` (`dm01v12.py` … `revise18_v12.py`, `dm14_dep.py`,
`dm16_dep.py`, `dm18_dep.py`, `dm02_remint.py`, `dm02_mrun.sh`, `dm02_hist.sql`, `r14.sh`, `r18.sh`,
`contig.py`, `sheet.sh`).

## 2 · The six revisions

**DM-02 1.2.** `auth_event` is keyed `(auth_event_id)` and partitioned by it. `recorded_at` stays first
in the row under the same name but loses its clock default, and is held to the ID's millisecond
(`auth_event_id_is_occurrence`, floor form) and `_id_is_v7`. `app.add_auth_event_month` sets the owner,
the guard (ALWAYS), the grant and the index names by suffix, Aug 2026–Dec 2027. `uuidv7_floor` was moved
before the table and `uuidv7_ms` added; the v1.1 naming block is folded into the function. One departure:
the fixture ID `0196cc00…01` (May 2025) is re-minted at its row's instant (3 sites). After it, the 95
printed lines are identical between 1.1 and 1.2. On 1.1, 15 of 17 S fail, most because of the outage
itself. The migration (5th file) adds **release N−1, RESTORE**: it gives the v1.1 table its own-form
months so logins resume before the expand step. It then runs dual-write, backfill, NOT VALID, swap and
contract; V00–V08 pass, and V09 is catalogue-equal to a fresh 1.2 build (452 rows).

**DM-01 1.2.** The detokenisation log's months come from `app.add_detokenisation_log_month` (four index
renames). By decision, the key stays `(recorded_at, detokenisation_id)`, as for DM-04: each row is one
fact, written once and never redelivered. §14: the `pseudonymous` class is seeded (0 months,
`erasure_request`; five classes on four clocks). `CREATE DOMAIN app.pid` is bytea with
`pid_is_16_bytes`. Two new CHECKs, `service_token_grant_not_pseudonymous` and
`token_mapping_not_pseudonymous`, stop the key from ever encrypting a token. The mint is SVC-20's (the
key is only ever wrapped in the database). Its bytes are fixed as UTF-8 purpose ‖ 0x00 ‖ the principal's
16 UUID bytes. A known-answer vector is reproduced in SQL from `sha256()` alone (P20). Open item 3 is
closed. No departures.

**DM-14 1.2.** `kill_switch` is now DM-00 §19's primitive, copied verbatim, plus ENABLE ALWAYS:
`kill_switch_known`, `_changer_format`, the guard, and the `seed:DM-14` seed. Three departures:
K01–K07 now attribute their changes (the BEFORE guard fires before any CHECK); K09 uses the new name and
a valid changer; G17 counts 15 triggers (the file had 14, not the 13 v34 stated). Open item 5 (flags
primitive) is closed.

**DM-05 1.2.** T-05.11 `kill_switch` for `artisan_self_registration`, copied verbatim. SVC-02 reads it
before it writes a `self_registration` applicant; field intake never reads it. It is seeded **disengaged**
because §19 names no launch state for it and F-05 is a launch path. No departures.

**DM-18 1.2.** ENG-06 gets the guard plus ENABLE ALWAYS. There is no `gen_schema.py`, so the schema was
edited by exact pair. **Finding:** the seed was a plain INSERT; it is now `ON CONFLICT (switch_key) DO
NOTHING`. One departure (K03–K06 and K09 attributed; K06's changer becomes `user_ops-desk`). ENG-06 now
has 159 assertions.

**DM-16 1.2.** The `kill_switch` collection (class `switch`: the app may find and update, the owner may
update) holds seven named clauses. The guard has three halves: the immutable `_id` (no rename),
`kill_switch_change_is_a_persons` (a document signed by the seed's changer must be in the seed's state),
and a compare-and-set on `changed_at`. That last half is the service's write, not the store's, because a
3.6 validator has no clock. The switch is seeded **engaged**: "offline evaluation suite not yet passed"
(item 7). One departure: the gates' T_CLASSES/T_APP copy gains the switch. 282 clauses are all named.

## 3 · New lessons

- A BEFORE ROW guard runs before every CHECK. Old tests that prove a CHECK with an unattributed change
  must be attributed first, or every one of them reports the guard.
- A partition's own GRANT is invisible to writes through the parent (PostgreSQL checks only the parent).
  Only a catalogue gate catches a month that is missing its grant.
- An outage migration needs a release N−1 that restores writes in the old form before it expands.
- V09 must run on a database without the suite's helper functions (drop `must_*` first).
- HMAC can be built in plpgsql from `sha256()` and `set_byte`, giving a schema-free known-answer test for
  a derivation the database must never perform. `rpad()` has no bytea form.
- A listing that splits right after its caption looks like an empty box: wrap it in `.keep`.
- MongoDB 3.6: a validator cannot see the old document or a clock. A switch guard there is the `_id`, a
  seed-state clause and the service's compare-and-set. Say which half is the store's and which the
  service's.

## 4 · What remains (none of it is data-model work)

- **Three launch prerequisites, each a rule version needing two approvers:** `pricing.bands` v2,
  `media.intake` v1, `notification.delivery` v1.
- **Chartered accountant:** invoice trigger; HSN codes and rates; place of supply, including B2B
  billing vs delivery state; invoice number format; the statute and start of the seven-year floor
  (DM-01 item 1). Retention periods for amendments 36, 39 and 49, with DPDP counsel.
- **Operations figures:** DM-06 7, DM-15 3/4, DM-17 3/4/5/8, DM-18 2/3/4/7.
  **Finance:** DM-18 5, amendment 6. **Counsel:** DM-18 6, DM-16 2.
  **Product:** DM-12 5, DM-15 7/8, DM-17 9/10/11, DM-18 12 (= amendment 46).
- **Production versions:** ClickHouse, MongoDB, OpenSearch (DM-16 item 8 too).
- **DM-16 7:** the assistant's offline evaluation suite. When it passes, a person disengages
  `support_assistant`.
- **Small inherited fixes for each document's next revision:** DM-08's four mid-token breaks (p6
  `cluster.batch_weekday`, p38 `kalakar.supply.artisan.v1`, `logistics.piece_projection`, p42
  `discrepancy_open_queue`); DM-09's three listings that drop lines without an ellipsis (intake,
  dispatch, exception queue); DM-06 open item 6 (display ID's full form); DM-07 open item 7; DM-17 item
  12. DM-02 and DM-01's `processed_event` months and the other hand-rolled factories still end in
  December 2027: before Oct 2027, either run `horizon.sh` and extend them, or convert each to a month
  function as was done here.
- Blueprint amendments: the next number is 54; none pending.
