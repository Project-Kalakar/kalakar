# Notification upgrade from DM-16 1.2 to 1.3

Read [0159](../decisions/0159-notification-drafts.md) and check the
[manifest](../data-model/MANIFEST.md). No upgrade has been made to
Swayam's Atlas cluster by the build.

## Disposable verification

Use fresh output folders under D:/Kalakar-temp on the laptop. Run one
suite at a time. The 1.2 suite first builds its populated world. The
upgrade uses fresh container credentials. The new suite checks old
records, refusal clauses, grants, stored invariants and failure cases.
The runner applies 0002 again to check restart. Never run these fixtures
on an existing database.

```bash
pnpm manifest:check
bash infra/scripts/test-notification-reader.sh
bash infra/scripts/run-suites.sh --out scratch-real --jobs 1 --all
pnpm suites:read scratch-real --all
bash infra/scripts/run-suites.sh --out scratch-ahead --jobs 1 --clock-ahead --all
pnpm suites:read scratch-ahead --all
pnpm --filter @kalakar/mongo test:integration
pnpm --filter @kalakar/svc-notification test:integration
```

## Existing database

1. Confirm the intended environment with operations, record its application
   revision, stop all writers and workers, take an encrypted recovery copy
   and verify it on a separate restore. Check both services. Do not expose
   the URI, any password, message content or document in a log.
2. With the 4.4 shell verify all 10 notification collections against 1.2,
   strict validation with error action, named indexes and least privilege.
   Run each stored invariant and resolve all returned IDs privately. Record
   the policy and template versions and Support switch state. Confirm
   collMod, index and role support. Never overwrite an unknown validator.
3. In an explicitly authorised development window the existing Atlas
   wrapper uses the development login (0095). Check the cluster first with
   `bash infra/scripts/atlas-apply.sh check`. For an existing 1.2 install
   use `bash infra/scripts/atlas-apply.sh upgrade-notification-1.3`.
   For an empty pair of databases use `apply DM-16`. Never rerun 0001
   over an existing installation. No Atlas role is modified by the wrapper.
4. At production deployment provide the scoped service roles separately
   under R-0002. Only SVC-15 needs find and insert on template_draft
   and template_review. The owner role holds maintenance rights. Grant
   neither service bypass, drop nor role administration. Verify the
   old version, two new TTL indexes on expires_at at zero seconds, the
   unique request and reader index, 12 collections, 13 empty invariant
   results and unchanged rule and template versions. Check Support again.
5. Keep writers stopped on any error. Check metadata against the exact
   recognised validators and verify the recovery copy before retrying
   0002. Resolve incompatible records through the owning service. Preserve
   approval evidence. If recovery is necessary, verify the encrypted
   restore separately and coordinate a controlled cutover. Never delete
   a live collection or seed a rule to repair a failed upgrade.
