# engines

The six engines of DM-18 (plan §B3, §B6). One schema file, `DM-18_schema.sql`, creates all six
databases; it runs against the `postgres` database (plan §B4.2).

| Folder | Engine | Database | Stage |
|---|---|---|---|
| `order-fulfilment/` | ENG-01 | `kalakar_eng_order` | 3 |
| `corporate-workflow/` | ENG-02 | `kalakar_eng_corporate` | 5 |
| `pricing/` | ENG-03 | `kalakar_eng_pricing` | 2 |
| `delivery-promise/` | ENG-04 | `kalakar_eng_promise` | 3 |
| `payout/` | ENG-05 | `kalakar_eng_payout` | 2 |
| `commission/` | ENG-06 | `kalakar_eng_commission` | not deployed (kill-switches engaged) |

Package names: `@kalakar/eng-<folder>`, for example `@kalakar/eng-pricing`.
An engine imports nothing from another engine's or service's folder, only from `packages/`.

The schema and its suite are copied once, into `_dm-18/` (decision 0010), not into each engine.
