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

**Meanwhile.** Nothing goes on Atlas. The schemas are applied, unchanged, only in the throwaway
MongoDB 8.0 test containers (4.4 shell applies them, 3.6 shell runs the suites). Stage 0 is not
blocked.

**Needed by:** stage 1, before the catalogue (DM-10) or media (DM-15) service is first deployed
to Atlas; DM-16 by stage 2.

**Status:** open.
