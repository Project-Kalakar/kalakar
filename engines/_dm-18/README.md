# engines/_dm-18

DM-18 (Engines & Event Catalogue, v1.2) ships one schema file that creates all six engine
databases. Its single copy lives here, owned by none of the six engines (decision 0010).

- `migrations/0001_dm-18_schema.sql`: run as superuser against the `postgres` database; it
  creates and `\connect`s `kalakar_eng_order`, `kalakar_eng_corporate`, `kalakar_eng_pricing`,
  `kalakar_eng_promise`, `kalakar_eng_payout` and `kalakar_eng_commission` (plan §B4.2).
- `tests/integration/DM-18_behavioural_tests.sql`: its behavioural suite, copied unchanged.

Never edit either file. Their md5 is in `docs/data-model/MANIFEST.md`.
