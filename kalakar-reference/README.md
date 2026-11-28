# kalakar-reference — everything needed to build the Kalakar website

Copied on 27 November 2026 from `C:\Users\swayam\OneDrive\Desktop\E-commerce Startup Strategy`.
Every file was checked by md5 against its original. **Do not edit these files**: they are the
source of truth the code is built from. A change to a data model is a separate revision.

**28 November 2026, by the founder:** the Startup Plan and the Cost & Revenue Model were replaced
by their v2.0 FINAL versions, from `E-commerce Startup Strategy\Final Business Plan and Model\`
(md5 checked). The July versions (Startup Plan 1.0 and its short form 1.1, Cost & Revenue Model
1.0) were removed; they are superseded and stay in the strategy folder.

## Read in this order

1. `01_build-plan/KALAKAR_SEED_BUILD_PLAN_v2.md`: the plan Claude Code follows (Part B).
2. `02_data-models/DM-00/DM-00_DIGEST.md`: the conventions every service follows.
3. The data models a stage uses (the plan's §B8 lists them).

## Folders

| Folder | What it holds |
|---|---|
| `01_build-plan/` | Seed Build Plan v2 |
| `02_data-models/DM-00/` | Foundations & Conventions 2.5 (PDF, HTML source), the digest, the kill-switch primitive |
| `02_data-models/DM-01 … DM-18/` | Each model's PDF, HTML source, `schema` (.sql or .js) and `behavioural_tests` |
| `03_architecture/` | System Blueprint 1.2 (PDF and HTML source) |
| `04_business/` | Business Review v2, Startup Plan v2.0 FINAL, Cost & Revenue Model v2.0 FINAL, business advice |
| `05_data-model-history/` | Handoff v35 (how the data model was closed) and Reference v33 (lookup for any future data-model revision; grep it, don't read it whole) |

## Data models and their current versions

| DM | Name | Version | Store | Extra files |
|---|---|---|---|---|
| 00 | Foundations & Conventions | 2.5 | — | `DM-00_switch_primitive.sql`, `DM-00_DIGEST.md` |
| 01 | Privacy Vault | 1.2 | PostgreSQL | |
| 02 | Identity & Access | 1.2 | PostgreSQL | `DM-02_migration_v1_2.sql` (upgrades a 1.1 database only; not for a fresh build) |
| 03 | Ledger & Payout | 1.1 | PostgreSQL | |
| 04 | Payment & Invoicing | 1.2 | PostgreSQL | |
| 05 | Artisan | 1.2 | PostgreSQL | |
| 06 | Piece & Sibling Sets | 1.1 | PostgreSQL | |
| 07 | Provenance | 1.1 | PostgreSQL | |
| 08 | Batch & Logistics | 1.2 | PostgreSQL | |
| 09 | Hub Operations & Stock | 1.2 | PostgreSQL | `DM-09_migration_v1_2.sql` (upgrade only) |
| 10 | Catalogue & Craft Taxonomy | 1.1 | MongoDB | |
| 11 | Availability & Reservation | 1.1 | PostgreSQL | |
| 12 | Order | 1.2 | PostgreSQL | |
| 13 | Corporate | 1.1 | PostgreSQL | |
| 14 | Campaign & Merchandising | 1.2 | PostgreSQL | (not deployed at launch) |
| 15 | Media & Search | 1.1 | MongoDB (+ OpenSearch templates, idle) | |
| 16 | Notification & Support | 1.2 | MongoDB | |
| 17 | Audit & Analytics | 1.2 | PostgreSQL (+ ClickHouse, idle) | `DM-17_analytics_schema.sql`, `DM-17_analytics_tests.py`, `DM-17_merkle_verify.py`, `DM-17_analytics_users.xml` |
| 18 | Engines & Event Catalogue | 1.2 | PostgreSQL (six databases) | |

## Not copied (stays in the strategy folder)

- `Technical execution/_revision_tools/`: scripts used only to revise data-model documents.
- `Old files/`.
