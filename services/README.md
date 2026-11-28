# services

One folder per service, one database per service (plan §B1.2, §B3). Each data model's schema
is the service's migration `0001`, copied byte for byte from `kalakar-reference/`, with its
md5 in `docs/data-model/MANIFEST.md`. Its behavioural suite is copied into
`tests/integration/` unchanged.

Exceptions (decision 0010): DM-16's one file is in `notification/` only (it also creates
`kalakar_support`); DM-17 is split, its PostgreSQL schema, suite and Merkle verifier in
`audit/` and its ClickHouse files in `analytics/`; DM-18 is in `engines/_dm-18/`.

| Folder | Service | Data model | Database | Stage |
|---|---|---|---|---|
| `gateway/` | HTTP edge | — | — | 0 |
| `bff-buyer/`, `bff-admin/` | BFFs | — | — | 1 |
| `bff-ops/` | BFF | — | — | 2 |
| `bff-artisan/`, `bff-corporate/` | BFFs | — | — | after launch |
| `privacy-vault/` | SVC-20 | DM-01 | `kalakar_vault` | 1 |
| `identity/` | SVC-01 | DM-02 | `kalakar_identity` | 1 |
| `artisan/` | SVC-02 | DM-05 | `kalakar_artisan` | 1 |
| `piece/` | SVC-03 | DM-06 | `kalakar_piece` | 1 |
| `provenance/` | SVC-04 | DM-07 | `kalakar_provenance` | 1 |
| `catalogue/` | SVC-05 | DM-10 | `kalakar_catalogue` (MongoDB) | 1 |
| `search/` | SVC-06 | DM-15 templates | — (seed: text index) | 1 |
| `media/` | SVC-07 | DM-15 | `kalakar_media` (MongoDB) | 1 |
| `availability/` | SVC-08 | DM-11 | `kalakar_availability` | 3 |
| `order/` | SVC-09 | DM-12 | `kalakar_order` | 3 |
| `payment/` | SVC-10 | DM-04 | `kalakar_payment` | 2 (gateway 3) |
| `logistics/` | SVC-11 | DM-08 | `kalakar_logistics` | 2 |
| `hub-ops/` | SVC-12 | DM-09 | `kalakar_hub` | 2 |
| `ledger/` | SVC-13 | DM-03 | `kalakar_ledger` | 2 |
| `corporate/` | SVC-14 | DM-13 | `kalakar_corporate` | 5 |
| `notification/` | SVC-15 | DM-16 | `kalakar_notification` (MongoDB) | 2 |
| `analytics/` | SVC-16 | DM-17 ClickHouse half | — | after launch |
| `support/` | SVC-17 | DM-16 | `kalakar_support` (MongoDB) | after launch |
| `audit/` | SVC-18 | DM-17 | `kalakar_audit` | 1 |
| `campaign/` | SVC-19 | DM-14 | `kalakar_campaign` (CI only) | not deployed |

Package names: `@kalakar/svc-<folder>`, for example `@kalakar/svc-identity`.
A service imports nothing from another service's or engine's folder, only from `packages/`
(plan §B1.1; the folder-boundary check enforces it).

Inside each service (blueprint layout, plan §B3): `src/domain`, `src/application`,
`src/infrastructure` (repositories, `migrations/0001_dm-NN_schema.sql`, outbox, consumers),
`src/api`, `src/events`, `contracts/`, `tests/unit`, `tests/integration`, `docs/`, and its own
`main.ts` (plan §B1.5).
