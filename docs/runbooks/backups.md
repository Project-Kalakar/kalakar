# Encrypted backup staging

The files in `infra/backup` are deployment templates. No timer or WAL setting is installed
in development. Test the scripts with `bash infra/scripts/test-backups.sh` after building
the pinned test images. This creates isolated databases on tmpfs and disposable keys.
Do not put recovery keys or backups in this repository.

## PostgreSQL

Use a dedicated Kalakar 16 cluster with the production database list, no extra tablespaces,
the Unix socket /tmp, port 5433 and the postgres OS account allowed to connect locally.
Keep authentication credentials in the deployment secret store. Enable replication access
for the local base backup. Mount `infra/scripts/backup.sh` read-only at /scripts/backup.sh.
Configure the following environment on the database container at deployment.

- `KALAKAR_PG_SYSTEM_ID` must match the identifier from `SELECT system_identifier FROM pg_control_system()` for this cluster.
- `KALAKAR_BACKUP_DIR` points to a dedicated persistent local filesystem outside PGDATA,
  owned by postgres, mode 0700. Require POSIX locks, atomic rename and sync support.
- `KALAKAR_BACKUP_CERT` is the absolute path to a trusted recovery recipient's RSA public
  certificate, mounted read-only. Verify ownership and fingerprint before installing.
  Keep a history of recovery keys off this server for every unexpired backup.

Set `wal_level=replica`, `archive_mode=on` and
`archive_command='bash /scripts/backup.sh wal %f'`. Set archive_timeout from the required
recovery window. Plan the server restart at deployment. Review
[PostgreSQL's continuous archiving guidance](https://www.postgresql.org/docs/16/continuous-archiving.html)
and the [base backup requirements](https://www.postgresql.org/docs/16/app-pgbasebackup.html).
The nightly process waits for required WAL to archive. Install the matching systemd service
and timer only when the deployment container name, mounts and recovery ownership are verified.
Check the first run, pg_stat_archiver and the backup destination before relying on it.

## Publication and recovery

A completed postgres directory contains a custom dump for each database and a compressed
physical base tar. WAL directories contain a single encrypted file. Ignore .partial.*
and lock files. SHA256SUMS detects accidental changes. Never trust it as independent proof.
Only upload completed sets to protected storage, preserving names and recovery metadata.
A local completion does not establish off-site success. Alert on a missed run, a failed
archiver, low space or expired certificate. Archiver failure can fill pg_wal. Do not
delete segments. Resolve the cause and check for continuity. Review abandoned partial
directories individually without automatic retention or sweeping.

Use a separate recovery environment and [OpenSSL CMS](https://docs.openssl.org/3.5/man1/openssl-cms/)
to decrypt with `-decrypt -binary -inform DER -recip CERT -inkey KEY`. Check the exit
status before consuming any output. Use private scratch storage until authentication
completes. Restore a database with pg_restore or use a verified physical base with its
matching WAL sequence for point-in-time recovery. Never aim a drill at a live database.
The test's restored synthetic row is not a deployment recovery record.

## MongoDB

Use `infra/backup/kalakar-mongo.service` and its timer as templates at deployment.
Preload the pinned image, install the script at the path in the unit and grant the
container's mongodb user exclusive access to the staging directory (0700). Provision
/etc/kalakar/mongo-backup with the following files outside the repository.

- `host.env` contains only KALAKAR_MONGO_HOST, the exact expected Atlas SRV hostname.
- `recipient.pem` is the trusted public recovery certificate.
- `tools.json` is a private 0400 or 0600 JSON object containing only the uri string,
  owned by the container's mongodb user. Use a dedicated restricted backup identity.
  Use the mongodb+srv scheme, encoded credentials, the approved host, a trailing slash
  and no database, query or fragment. Never pass this value in a unit, argv or a log.

The five archives cover catalogue, media, notification, support and search. Check
SHA256SUMS, authenticate each complete decrypted archive privately, then use
mongorestore with --gzip and --archive in the isolated recovery environment.
[MongoDB Database Tools](https://www.mongodb.com/docs/database-tools/mongodump/)
supports a config file and archive streams. Check the live tier's user permissions and
consistency guarantees at deployment. The selected-database dumps have no oplog replay.
They cannot establish a single transactionally consistent restore point across services.

Use `bash /scripts/backup.sh mongo-check` with the same settings to validate the file
and allowed host offline. It makes no database connection. It cannot confirm credentials.

### Offline recovery check

Run `bash infra/scripts/test-backups.sh mongo` with the pinned test image
for the MongoDB check alone. [0169](../decisions/0169-isolated-mongo-recovery.md)
uses synthetic data on temporary filesystems in a container with no
network access. It changes the source after backup, stops it and checks
the five archive names and checksums before decrypting. It also checks
that missing, extra, linked, changed and swapped files and a repeated
manifest entry cause a refusal.

Look for the source shutdown, inventory checks and final recovery message.
The target starts empty on another port. Each original namespace must
contain exactly the two original records, the unique marker index and
the validator. Investigate any later record or unexpected namespace.
Keep this exercise separate from the operations report below. It gives
no evidence about the deployment, independent off-site storage or a
common recovery instant.

## Monitoring evidence at deployment

After independently verifying a completed encrypted set off the server, operations
publishes a report for Monitoring (0126). Verify all PostgreSQL databases, the physical
base and continuous WAL, all five MongoDB archives and the event archive. After a
successful isolated restore, also check application integrity, the audit anchors and
the [full provenance walk](provenance-verification.md). Keep the underlying logs
and the off-site evidence independently. Sign only verified results. Never sign a
local staging probe or put a signing key in the application.

Use a dedicated Ed25519 signing key held by operations. Configure the host with
`RECOVERY_PUBLIC_KEY` (base64 of the DER SubjectPublicKeyInfo) and
`RECOVERY_DEPLOYMENT` (a unique 1–64 character lower-case ASCII identifier with
digits or hyphens). Pin that public key separately from the reports. Mount the
operations directory read-only at `/run/kalakar`. Publish `recovery.json` by
atomic replacement in that directory. Restrict writes to the operations publisher.

The outer JSON object contains only `report` (a string with the inner JSON) and
`signature` (standard base64 of the Ed25519 signature of the exact UTF-8 bytes
of that string). The inner JSON follows `recoveryRecord` in
`packages/contracts/src/monitoring.ts`. All timestamps use UTC with three
fractional digits and a trailing Z.

- `deployment` matches the configured identifier. `reportedAt` is the time of verification.
- `backup` is null until the first verified set. Then include `completedAt` and
  `postgres`, `wal`, `mongo`, `eventArchive`, `encrypted`, `offsiteVerified` all true.
- `restore` is null until the first verified drill. Then include the restored set's
  `backupAt`, the drill's `startedAt` and `completedAt`, and both `isolated` and
  `fullRecoveryVerified` true. A drill may have used a previous backup.

Keep the newest successful results across failed attempts. Alert separately on
failures and missed schedules. Check that the report timestamp advances against the
independent record. A previously valid report can still verify after rollback.
If Monitoring rejects the evidence, check the mount, clocks, signature, deployment
and chronology against the original record. Never edit the signed contents by hand.
