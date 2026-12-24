# 0121 · Seal an India day and verify the locked version before recording it

21 December 2026 · Codex · **Option C confirmed by Swayam on 25 December 2026** · 4.08, DM-17 §§07–08, D-34

Keep a fingerprint of each day's audit records in separate, locked storage. Verify it
regularly and raise an alert if evidence is missing or changed. Legal counsel still
needs to confirm the retention period before deployment.

At 02:15 India time SVC-18 calls the delivered seal for the previous day, including
an empty day. Verify raw records and retained leaves independently (0120). No network
calls under database locks. Write the JSON evidence at audit_record/YYYY-MM-DD.json
only if absent, with S3 Object Lock in COMPLIANCE mode. Read back the exact version,
body, retention and mode before asking the database to recompute and index the root.
Repeat the same command with `--run-job audit.seal_day` after a lost response. It
can resume at the existing seal and adopt a single matching protected version.

[Object Lock](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html)
protects a version. New versions and delete markers can hide it. Require
[conditional creation](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html)
in the bucket policy too. Refuse multiple versions, delete markers, incomplete listings,
missing indexed versions or mismatches. Never overwrite, delete or silently replace
evidence. On P1 preserve the index and all versions and investigate with operations.

Configure AUDIT_LOCK_BUCKET (dedicated, versioned, Object Lock enabled), AUDIT_LOCK_REGION
and AUDIT_LOCK_DAYS. No default duration. Counsel must set the longest retention class
plus disposal time, strictly beyond the seven-year floor. Use the deployment role for
S3. Allow checking Object Lock, listing versions, conditional creation with retention
and reading object versions and retention. Give no delete permissions. No local endpoint
override in production. A missing configuration must fail the production job.

Leave the development job off unless a separate locked test bucket is explicitly configured.
For disposable tests only, also set AUDIT_LOCK_ENDPOINT, AUDIT_LOCK_KEY and AUDIT_LOCK_SECRET.
Only loopback and Compose's MinIO are allowed for the local endpoint. Never point this at the
event archive. Test Object Lock on real AWS and review the policy at deployment. Do not
use a synthetic lifetime or make a real lock as part of setup.

On Sundays the job samples an existing version and sends a create-only request with the
same evidence. Require a 412 response, then read the pinned version. This exercises
conditional creation. Separately verify the compliance mode and retention read back from
storage. A skipped calendar day since the first recorded day is an alarm, even for an
empty day. Never fill historical gaps automatically or backdate a seal. The quarterly
restore drill and independent verification of all historical versions still require 4.04.
