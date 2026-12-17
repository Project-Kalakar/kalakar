# 0095 · Atlas and local storage in development

- **Date:** 17 December 2026
- **Decided by:** Claude Code, under decision 0094 (the founder: make the building choices for a fully
  working site, and record them); the founder chose the one Atlas login (0094, item 1)
- **Asked for:** tasks 0.10 and 0.21; request R-0002; a site with nothing "off" on the laptop

## What exists now

1. **The schemas on Atlas.** `infra/scripts/atlas-apply.sh apply DM-10 DM-15 DM-16` runs each copied
   schema, unchanged and byte for byte as `MANIFEST.md` lists it, in the 4.4 legacy shell (decision 0004)
   against the founder's cluster, after `infra/atlas/schema-preamble.js`. The preamble records the
   `createRole` and `createUser` commands Atlas refuses instead of sending them, gives back the shell's own
   connection for each schema's `new Mongo(...)` (DM-16 names a fixed local address), and lets `auth`
   succeed on it. Everything else (collections, validators, indexes, seeds) runs as the schema writes it.
   The script refuses a database that already has collections, and prints no address. Applied on
   17 December 2026: `kalakar_catalogue` 13 collections, `kalakar_media` 8, `kalakar_notification` 10,
   `kalakar_support` 10; Search makes `kalakar_search`'s one collection itself (0068). The sixteen
   commands not sent are what Atlas will need made at deploy (R-0002).
2. **One login.** In `.env`, `MEDIA_`, `CATALOGUE_`, `SEARCH_` and `NOTIFICATION_MONGODB_URI` are the
   founder's `MONGODB_URI` (0094). The data models' own users and roles are still made, and their
   permissions tested, in the throwaway containers.
3. **Links a browser opens.** Inside compose the host reaches MinIO as `minio:9000`, which a browser
   cannot. Two development-only settings, `MEDIA_S3_LINK_ENDPOINT` and `ARTISAN_S3_LINK_ENDPOINT`, give
   the address written into signed links (an upload, a reviewer's view, an agreement scan); Media and
   Artisan keep using their own address for everything else. Both are refused in production and when the
   service has no storage address of its own (AWS has one address for both).
4. **Compose gives the host** the buckets, region, addresses and MinIO keys for pictures, agreement scans
   and local e-mail; `services/media/scripts/dev-buckets.mjs` makes the four buckets (Media's library versioned,
   its quarantine not). Local e-mail's sender is `no-reply@kalakar.invalid`, a reserved name that can
   be nobody's mailbox.
5. **The offline field form's key** (`ARTISAN_FIELD_KEY`, 0055) was made for this laptop and is in
   `.env` only.

With these, the development host's health page shows every check "ok" and none "off".

## Not yet

- Atlas's own users and custom roles (R-0002, at deploy).
- Task 0.21 (every login's password from the secret store) waits for those users.
