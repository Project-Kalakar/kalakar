# Verify provenance after a restore

The daily sample runs in the host at 03:45 India time. A missing completion is a missed
control. Check the scheduler log and the latest entry for each kind.

```sql
SELECT DISTINCT ON (run_kind) run_kind, completed_at, snapshot_label, chains_walked,
       events_walked, breaks_found, first_break_piece_id, first_break_chain_seq
FROM app.chain_verification_run
ORDER BY run_kind, completed_at DESC;
```

For the quarterly check use a separate restored copy of DM-07 in the configured PostgreSQL
cluster. Keep the service role's read access. Use a unique database name starting with
`kalakar_provenance_restore_` followed by a lower-case alphanumeric restore identifier
(underscores allowed after the first character, at most 34 characters). Confirm the backup
and point in time against the restore log. Keep personal data out of the database name.
Do not point the application at the restore. Run this command from the seed image with
the normal host environment, replacing the example database name with the actual restore.

```sh
node /app/services/provenance/dist/main.js --verify-restored kalakar_provenance_restore_example
```

Check the exit status and the new full_quarterly row in the live register. Verify the
snapshot label, totals and completion time against the restore. A failed read leaves no
completed report. A detected break exits unsuccessfully after writing the findings.

Treat a break as P1. Freeze the affected public page at the CDN, preserve the register
and compare the named position with the nearest point-in-time restore. Check the other
chains in the affected scope. Escalate to the operator responsible for the incident.
Do not edit any link. Keep deployment and restore evidence for the investigation.
