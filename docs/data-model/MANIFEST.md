# Data-model manifest

Every data-model file copied out of `kalakar-reference/` into the code, with the md5 it must
keep (plan §B0.2, §B1.4; CLAUDE.md rules 1–3). A copy is byte-identical to its source, never
edited, and stored by git without line-ending conversion (`.gitattributes`, decision 0006).

- **Check:** `infra/tools/check-manifest.mjs`, `pnpm manifest:check` (task 0.17; CI task 0.23) recomputes the md5 of
  every copy and every source listed below and fails on any difference, on a file missing, or on
  a data-model file in the code that this table does not list.
- **Change:** keep every delivered version. Decision 0109 adds the DM-12 1.3 sources in
  `docs/data-model/versions` and their copies beside 1.2. The reference folder stays untouched.
- Decision 0113 adds the DM-13 1.2 migration and 27 behavioural probes in the same way.
- Decision 0144 adds the DM-15 1.2 migration and 222 probes after the delivered 304.
- Decision 0159 adds the DM-16 1.3 migration and 67 probes after the delivered 575.
- Destinations the plan leaves open are in decision 0010.

_Written 28 November 2026 (task 0.16). 42 copies of 41 source files: DM-00 to DM-18._

_17 December 2026: DM-04 revision 1.3 (decision 0098, under 0094): an upgrade written beside
revision 1.2's files, which are unchanged, and its own nine assertions, run after the sixty-four.
Bootstrap applies the schema, then each `000N_dm-nn_migration_*.sql` in order._

_17 December 2026: DM-01 revision 1.3 (decision 0101, under 0094): a buyer's read of their own
value, written beside revision 1.2's files, which are unchanged, and its own ten assertions, run
after the ninety-two._

_3 December 2026: DM-18's suite carries the T15 fixture fix of decision 0020 (it was md5
`262f81375c53411d7fecde4e264609a4`). It is otherwise v1.2._

## Copies

| Copy | Source | DM | Version | md5 |
|---|---|---|---|---|
| `packages/flags/tests/integration/DM-00_switch_primitive.sql` | `kalakar-reference/02_data-models/DM-00/DM-00_switch_primitive.sql` | DM-00 | 2.5 | `249b32313f402c7cab7d809d3d6fce8e` |
| `docs/data-model/DM-00_DIGEST.md` | `kalakar-reference/02_data-models/DM-00/DM-00_DIGEST.md` | DM-00 | 2.5 | `56812327699feeeb1cbee2a42991833f` |
| `services/privacy-vault/src/infrastructure/migrations/0001_dm-01_schema.sql` | `kalakar-reference/02_data-models/DM-01/DM-01_schema.sql` | DM-01 | 1.2 | `0c7da69b4ecc89b5bd521c883c8a04fd` |
| `services/privacy-vault/tests/integration/DM-01_behavioural_tests.sql` | `kalakar-reference/02_data-models/DM-01/DM-01_behavioural_tests.sql` | DM-01 | 1.2 | `038f7b8b90267b42b910aeea106b8c8d` |
| `services/privacy-vault/src/infrastructure/migrations/0002_dm-01_migration_v1_3.sql` | `kalakar-reference/02_data-models/DM-01/DM-01_migration_v1_3.sql` | DM-01 | 1.3 | `98bd8a2a3322e366f6b8659c126a0eaa` |
| `services/privacy-vault/tests/integration/DM-01_v1_3_behavioural_tests.sql` | `kalakar-reference/02_data-models/DM-01/DM-01_v1_3_behavioural_tests.sql` | DM-01 | 1.3 | `18bd91de7baaca2cb21d8b214a578793` |
| `services/identity/src/infrastructure/migrations/0001_dm-02_schema.sql` | `kalakar-reference/02_data-models/DM-02/DM-02_schema.sql` | DM-02 | 1.2 | `326e494fb86f861f2c82f89283ec193a` |
| `services/identity/tests/integration/DM-02_behavioural_tests.sql` | `kalakar-reference/02_data-models/DM-02/DM-02_behavioural_tests.sql` | DM-02 | 1.2 | `b6862f4962562964d9c7bd9bf1317d75` |
| `services/ledger/src/infrastructure/migrations/0001_dm-03_schema.sql` | `kalakar-reference/02_data-models/DM-03/DM-03_schema.sql` | DM-03 | 1.1 | `455985a7005e21e9b7dc2b10ba4f6388` |
| `services/ledger/tests/integration/DM-03_behavioural_tests.sql` | `kalakar-reference/02_data-models/DM-03/DM-03_behavioural_tests.sql` | DM-03 | 1.1 | `e0e2f9489966eb9e3a102d9e181757cf` |
| `services/payment/src/infrastructure/migrations/0001_dm-04_schema.sql` | `kalakar-reference/02_data-models/DM-04/DM-04_schema.sql` | DM-04 | 1.2 | `2809c7bc8866a8876f4770c39774754c` |
| `services/payment/tests/integration/DM-04_behavioural_tests.sql` | `kalakar-reference/02_data-models/DM-04/DM-04_behavioural_tests.sql` | DM-04 | 1.2 | `feec2ca4fad6b34fb5546fe3618d256f` |
| `services/payment/src/infrastructure/migrations/0002_dm-04_migration_v1_3.sql` | `kalakar-reference/02_data-models/DM-04/DM-04_migration_v1_3.sql` | DM-04 | 1.3 | `8c72f3b32980da301bda4d1d5032251d` |
| `services/payment/tests/integration/DM-04_v1_3_behavioural_tests.sql` | `kalakar-reference/02_data-models/DM-04/DM-04_v1_3_behavioural_tests.sql` | DM-04 | 1.3 | `20922b1b32122e25a838744401097732` |
| `services/artisan/src/infrastructure/migrations/0001_dm-05_schema.sql` | `kalakar-reference/02_data-models/DM-05/DM-05_schema.sql` | DM-05 | 1.2 | `f8fe91d19309ceb4c249cde42ee72f79` |
| `services/artisan/tests/integration/DM-05_behavioural_tests.sql` | `kalakar-reference/02_data-models/DM-05/DM-05_behavioural_tests.sql` | DM-05 | 1.2 | `50e4c85b9d10e3682085ada3f6e4d398` |
| `services/piece/src/infrastructure/migrations/0001_dm-06_schema.sql` | `kalakar-reference/02_data-models/DM-06/DM-06_schema.sql` | DM-06 | 1.1 | `cb87d602f38396940807047b5f807e71` |
| `services/piece/tests/integration/DM-06_behavioural_tests.sql` | `kalakar-reference/02_data-models/DM-06/DM-06_behavioural_tests.sql` | DM-06 | 1.1 | `0be627ac564eabd03c0fccaaa17b46cf` |
| `services/provenance/src/infrastructure/migrations/0001_dm-07_schema.sql` | `kalakar-reference/02_data-models/DM-07/DM-07_schema.sql` | DM-07 | 1.1 | `1ca2882d3c7ba73f178f33c7838a88ba` |
| `services/provenance/tests/integration/DM-07_behavioural_tests.sql` | `kalakar-reference/02_data-models/DM-07/DM-07_behavioural_tests.sql` | DM-07 | 1.1 | `53861b6c5c81662fbd57e72a04f8dd9e` |
| `services/logistics/src/infrastructure/migrations/0001_dm-08_schema.sql` | `kalakar-reference/02_data-models/DM-08/DM-08_schema.sql` | DM-08 | 1.2 | `9bc7b373754292522466c5f8d159f39a` |
| `services/logistics/tests/integration/DM-08_behavioural_tests.sql` | `kalakar-reference/02_data-models/DM-08/DM-08_behavioural_tests.sql` | DM-08 | 1.2 | `646d9e2df1c4a8b4960324523f482339` |
| `services/hub-ops/src/infrastructure/migrations/0001_dm-09_schema.sql` | `kalakar-reference/02_data-models/DM-09/DM-09_schema.sql` | DM-09 | 1.2 | `00aaf39aed9c22185d2b0318ccd4a31e` |
| `services/hub-ops/tests/integration/DM-09_behavioural_tests.sql` | `kalakar-reference/02_data-models/DM-09/DM-09_behavioural_tests.sql` | DM-09 | 1.2 | `e8294644eae8ca897f5c269d39d89896` |
| `services/catalogue/src/infrastructure/migrations/0001_dm-10_schema.js` | `kalakar-reference/02_data-models/DM-10/DM-10_schema.js` | DM-10 | 1.1 | `3d7f15a7aca9355835cb89755b926f0b` |
| `services/catalogue/tests/integration/DM-10_behavioural_tests.js` | `kalakar-reference/02_data-models/DM-10/DM-10_behavioural_tests.js` | DM-10 | 1.1 | `c7264a3c8ba751700f99694d6b4f0f92` |
| `services/availability/src/infrastructure/migrations/0001_dm-11_schema.sql` | `kalakar-reference/02_data-models/DM-11/DM-11_schema.sql` | DM-11 | 1.1 | `b138a98268bf97129a1f93af5878d566` |
| `services/availability/tests/integration/DM-11_behavioural_tests.sql` | `kalakar-reference/02_data-models/DM-11/DM-11_behavioural_tests.sql` | DM-11 | 1.1 | `ac2f4ed270bb0ef31fb84f3e9dd6ee8e` |
| `services/order/src/infrastructure/migrations/0001_dm-12_schema.sql` | `kalakar-reference/02_data-models/DM-12/DM-12_schema.sql` | DM-12 | 1.2 | `82302c3bee15ee73a73595ffcbf4f2c1` |
| `services/order/tests/integration/DM-12_behavioural_tests.sql` | `kalakar-reference/02_data-models/DM-12/DM-12_behavioural_tests.sql` | DM-12 | 1.2 | `cf030214e82c5f2a73ef542d6ba87e04` |
| `services/order/src/infrastructure/migrations/0002_dm-12_migration_v1_3.sql` | `docs/data-model/versions/DM-12/DM-12_migration_v1_3.sql` | DM-12 | 1.3 | `f7f4759715b5eed43e63ef0f7ceea55d` |
| `services/order/tests/integration/DM-12_v1_3_behavioural_tests.sql` | `docs/data-model/versions/DM-12/DM-12_v1_3_behavioural_tests.sql` | DM-12 | 1.3 | `24bd4fdefed14cd38ef9294cd22b232f` |
| `services/corporate/src/infrastructure/migrations/0001_dm-13_schema.sql` | `kalakar-reference/02_data-models/DM-13/DM-13_schema.sql` | DM-13 | 1.1 | `0429cf06d7bd643d30be4573db7716b6` |
| `services/corporate/tests/integration/DM-13_behavioural_tests.sql` | `kalakar-reference/02_data-models/DM-13/DM-13_behavioural_tests.sql` | DM-13 | 1.1 | `c191929c12278af88909c2235d4da407` |
| `services/corporate/src/infrastructure/migrations/0002_dm-13_migration_v1_2.sql` | `docs/data-model/versions/DM-13/DM-13_migration_v1_2.sql` | DM-13 | 1.2 | `8bc2895dd49dd280ef3e61f2acfcad92` |
| `services/corporate/tests/integration/DM-13_v1_2_behavioural_tests.sql` | `docs/data-model/versions/DM-13/DM-13_v1_2_behavioural_tests.sql` | DM-13 | 1.2 | `e63cc42f4d5905df56f9464dde3caa83` |
| `services/campaign/src/infrastructure/migrations/0001_dm-14_schema.sql` | `kalakar-reference/02_data-models/DM-14/DM-14_schema.sql` | DM-14 | 1.2 | `75881900315a91510eff841f9f58dc2d` |
| `services/campaign/tests/integration/DM-14_behavioural_tests.sql` | `kalakar-reference/02_data-models/DM-14/DM-14_behavioural_tests.sql` | DM-14 | 1.2 | `892e0bf7fc1e06028071999025490511` |
| `services/media/src/infrastructure/migrations/0001_dm-15_schema.js` | `kalakar-reference/02_data-models/DM-15/DM-15_schema.js` | DM-15 | 1.1 | `b32f6826bf2c1393905824caff61a42d` |
| `services/media/tests/integration/DM-15_behavioural_tests.js` | `kalakar-reference/02_data-models/DM-15/DM-15_behavioural_tests.js` | DM-15 | 1.1 | `fed62fd260b67086100c842122d8428e` |
| `services/media/src/infrastructure/migrations/0002_dm-15_migration_v1_2.js` | `docs/data-model/versions/DM-15/DM-15_migration_v1_2.js` | DM-15 | 1.2 | `dff016d39e4eb6e6083c073b1ae1ce1f` |
| `services/media/tests/integration/DM-15_v1_2_behavioural_tests.js` | `docs/data-model/versions/DM-15/DM-15_v1_2_behavioural_tests.js` | DM-15 | 1.2 | `9f9cf96f4356e59ee7b6453378b4a954` |
| `services/notification/src/infrastructure/migrations/0001_dm-16_schema.js` | `kalakar-reference/02_data-models/DM-16/DM-16_schema.js` | DM-16 | 1.2 | `74dde98d18bd7a144cf6b0015711a765` |
| `services/notification/tests/integration/DM-16_behavioural_tests.js` | `kalakar-reference/02_data-models/DM-16/DM-16_behavioural_tests.js` | DM-16 | 1.2 | `570f008cc8f803ef7d76a919297cf9f1` |
| `services/notification/src/infrastructure/migrations/0002_dm-16_migration_v1_3.js` | `docs/data-model/versions/DM-16/DM-16_migration_v1_3.js` | DM-16 | 1.3 | `7a25393892ea62d04c592959c5a4a5cd` |
| `services/notification/tests/integration/DM-16_v1_3_behavioural_tests.js` | `docs/data-model/versions/DM-16/DM-16_v1_3_behavioural_tests.js` | DM-16 | 1.3 | `4d10968bcfe61605635f4c9e0c7c15ec` |
| `services/audit/src/infrastructure/migrations/0001_dm-17_schema.sql` | `kalakar-reference/02_data-models/DM-17/DM-17_schema.sql` | DM-17 | 1.2 | `b0bcd5a2c4958f967aa2f6b6f7000a07` |
| `services/analytics/src/infrastructure/migrations/0001_dm-17_analytics_schema.sql` | `kalakar-reference/02_data-models/DM-17/DM-17_analytics_schema.sql` | DM-17 | 1.2 | `90a1e58d7311f954310b555d24a6548f` |
| `services/analytics/src/infrastructure/clickhouse/DM-17_analytics_users.xml` | `kalakar-reference/02_data-models/DM-17/DM-17_analytics_users.xml` | DM-17 | 1.2 | `4e38c1e624d6de684e4ad6d5b26878b4` |
| `services/audit/tests/integration/DM-17_behavioural_tests.sql` | `kalakar-reference/02_data-models/DM-17/DM-17_behavioural_tests.sql` | DM-17 | 1.2 | `e66aab4a3d9b4fc785d7704dd7c110b9` |
| `services/analytics/tests/integration/DM-17_analytics_tests.py` | `kalakar-reference/02_data-models/DM-17/DM-17_analytics_tests.py` | DM-17 | 1.2 | `635c04fd60170a0b8a22214a6eb2d692` |
| `services/audit/tests/integration/DM-17_merkle_verify.py` | `kalakar-reference/02_data-models/DM-17/DM-17_merkle_verify.py` | DM-17 | 1.2 | `b554caaf800cf5bc3c2487437e16e945` |
| `engines/_dm-18/migrations/0001_dm-18_schema.sql` | `kalakar-reference/02_data-models/DM-18/DM-18_schema.sql` | DM-18 | 1.2 | `e00ded1e11bd8e7e245cd711d795dfc5` |
| `engines/_dm-18/tests/integration/DM-18_behavioural_tests.sql` | `kalakar-reference/02_data-models/DM-18/DM-18_behavioural_tests.sql` | DM-18 | 1.2 | `497d5115c3646ef6c126d9f8c2a9c74b` |

The DM-00 switch primitive is a self-contained test (14 checks); it is run alone, in its own
container, because it creates DM-14's role names.

DM-17's stated 307 assertions are 202 (`DM-17_behavioural_tests.sql`) + 28
(`DM-17_merkle_verify.py`, against `kalakar_audit`) + 77 (`DM-17_analytics_tests.py`,
ClickHouse). Stage 0 runs the first two (230); the ClickHouse suite runs once analytics is built.

## Deliberately not copied

| Source | DM | md5 | Why |
|---|---|---|---|
| `kalakar-reference/02_data-models/DM-02/DM-02_migration_v1_2.sql` | DM-02 | `d1d3b0b019c315bd68a35d3d911e73b4` | Upgrades a 1.1 database only; a fresh build never runs it (plan §B6; decision 0010) |
| `kalakar-reference/02_data-models/DM-09/DM-09_migration_v1_2.sql` | DM-09 | `d9d06d7b3f924609c1412c16206f4d8b` | Upgrades a 1.1 database only; a fresh build never runs it (plan §B6; decision 0010) |

The PDFs and HTML sources of every data model, and the documents outside `02_data-models/`,
are read in place and never copied.
