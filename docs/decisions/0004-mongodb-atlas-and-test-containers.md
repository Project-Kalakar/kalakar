# 0004 · MongoDB: Atlas for the app, throwaway containers for the data-model tests

- **Date:** 28 November 2026
- **Decided by:** the founder
- **Asked for:** stage 0, tasks 0.10, 0.20, 0.38, 0.43, 0.44 (plan §B4, stage-0 MongoDB decision)

## Question

Which MongoDB version runs in production, and how do the three MongoDB suites (DM-10, DM-15,
DM-16), written for the legacy `mongo` shell and proven on 3.6.8, run: an old-shell image for
tests, or a port to `mongosh`?

## Answer

- **The app uses MongoDB Atlas only**, in development and production. No MongoDB container runs
  for the app (none in Docker Compose). The founder sets up the Atlas cluster and gives the
  connection details for `.env`.
- **Version 8.0**, the version Atlas Free and Flex clusters run. Moving to 9.0 needs a dedicated
  cluster (from $56.94 a month, mongodb.com/pricing, read 28 Nov 2026). That is a later
  decision for the founder.
- **The three suites run in throwaway MongoDB 8.0 containers**, on this laptop when Claude Code
  runs them and in CI. A container exists only while its suite runs and is deleted afterwards.
  The founder: "if Atlas will block some tests then use local MongoDB".
- **No suite is ported to `mongosh`.** No file changes. The legacy shells run them:
  - the **4.4** legacy shell applies each schema;
  - the **3.6** legacy shell runs each behavioural suite.

## Why Atlas cannot run the suites

- Atlas refuses `createUser`, `createRole` and the other user/role commands from a shell. Users
  and custom roles are made only through the Atlas UI, CLI or Administration API
  (mongodb.com/docs/atlas/unsupported-commands, …/security-add-mongodb-roles). All three schema
  files create their own roles and users.
- DM-16's schema and suite hard-code `127.0.0.1:27018` and the administrator `root`/`rootpw`.
- Each suite needs an empty server, and is not idempotent.

## Evidence (probe, 28 Nov 2026)

Throwaway containers; `kalakar-reference/` mounted read-only; nothing copied or changed.

| Shell used | Server | DM-10 | DM-15 | DM-16 |
|---|---|---|---|---|
| 5.0 legacy, for both | 8.0.38 | 179/179 | 304/304 | 548/575 |
| 4.4 legacy, for both | 8.0.38 and 9.0.8 | 179/179 | 304/304 | 548/575 |
| 3.6 legacy, for both | 8.0.38 and 9.0.8 | 179/179 | schema fails | schema fails |
| **4.4 applies schema, 3.6 runs suite** | **8.0.38 and 9.0.8** | **179/179** | **304/304** | **575/575** |

- The 27 DM-16 failures with 4.4/5.0 shells are all grant refusals (expected code 13). The
  server refuses correctly. The newer shells return the refusal as a `WriteCommandError` with
  no `ok` field, which the suite's `codeOf` helper reads as success.
- The 3.6 shell's `createUser` helper hashes the password on the client. MongoDB 8.0+ then
  refuses the login, so DM-15's and DM-16's schemas stop at their first login. DM-10 creates its
  users with a raw command and is unaffected.
- `mongosh` was rejected for a further reason: it stores a plain `1` as a 32-bit integer where
  the legacy shell stores a double, and the suites test exactly that difference (DM-00 digest,
  traps 10 and 20).
- The probe ran a standalone server. The CI containers are checked again as a replica set of
  one, which the app's transactions need. **Done 28 Nov 2026 (session 3):** on MongoDB 8.0.38
  as a one-node replica set (`infra/scripts/bootstrap-mongo.sh`), DM-10 179/179, DM-15 304/304,
  DM-16 575/575; the same with the shells' clock one year ahead.

## Consequences

- Plan §B2 ("one node as a replica set", on the server) and §B4 (bootstrap on our own server)
  change: MongoDB is on Atlas. The 8 GB server no longer hosts MongoDB; sizing is reviewed at
  deploy.
- Task 0.10 becomes "MongoDB: Atlas for the app; throwaway 8.0 containers for the suites".
- Task 0.20 (`bootstrap-mongo.sh`) covers the test containers in stage 0. Applying the schemas
  **to Atlas** needs an Atlas form of their user and role setup: a request is written in
  `docs/data-model/REQUESTS.md`, to be resolved before stage 1 (catalogue, media).
- The 3.6 and 4.4 shells are used only to run data-model files in test containers, never by the
  app, which uses the official Node.js `mongodb` driver.
- Atlas transactions on Free/Flex (needed for document + outbox writes) are to be confirmed on
  the founder's cluster at stage 1; the Atlas pages read do not say.
