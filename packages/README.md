# packages

Shared code: DM-00's conventions turned into code (plan §B5). The only folder services, engines
and apps may import from.

| Package | Implements | Stage |
|---|---|---|
| `ids` | UUIDv7; display IDs (Crockford base32); prefix registry (DM-00 §06) | 0 |
| `money` | Paise, never floats; rounding; GST helpers reading `gst.hsn` rule versions (§05) | 0 |
| `events` | The 16-field envelope; a schema per event; additive-only evolution (§15, §16) | 0 |
| `db` | Pool per service; transactions with isolation level; `40001`/`40P01` retry; ascending-key locks (§22) | 0 |
| `mongo` | Client per service; names the validator clause that refused a write | 0 |
| `outbox` | Write in the same transaction; relay; event archive (§B9) | 0 |
| `rules` | `rule_version` read by instant; pinning (§19) | 0 |
| `audit` | Builds `AuditRecorded` for every state change (DM-17 §03) | 0 |
| `flags` | `switch_engaged(key)`: a missing row reads as engaged | 0 |
| `testing` | Testcontainers helpers; fixture builders that mint correct IDs | 0 |
| `contracts` | Typed interfaces between services, and the module, job, health and BFF types the host loads; OpenAPI and AsyncAPI from stage 1 | 0 |
| `privacy` | Vault client; personal-data markers; log redactor (§14) | 1 |
| `permissions` | DM-02's permission catalogue; guards; step-up and dual control | 1 |
| `sagas` | Saga primitive over DM-18's tables (§18) | 2 |
| `observability` | Logs, metrics, health | as needed |
| `ui` | Shared interface components | 1 |

Package names: `@kalakar/<folder>`, for example `@kalakar/ids`.
A package imports only other packages, never a service, engine, app or host.

**Layout of a package** (`infra/tools/new-package.mjs` writes it): TypeScript source in `src/`,
Jest tests in `tests/unit/` and, where it needs real servers, `tests/integration/`. Workspace
imports resolve to source through the `kalakar-source` export condition (tests, lint, typecheck,
the folder-boundary check); `pnpm build` writes `dist/`, which is what Node runs.
