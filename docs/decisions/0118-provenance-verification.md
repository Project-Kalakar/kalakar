# 0118 · Daily and restored provenance walks

21 December 2026 · Codex · **Option C confirmed by Swayam on 24 December 2026** · 4.10, DM-07 T-07.07, plan §B9

Check a random sample of up to 1,000 product histories daily and every history in the
separate database restored during each quarterly backup test. Raise a critical alert
when a check detects a break and preserve the original records for investigation.

Run SVC-04's sample at 03:45 India time. Select up to 1,000 chains at random as specified
in DM-07. Check each with the delivered app.verify_chain and check position continuity
and the presence of genesis. Use one repeatable-read snapshot and fetch results in batches.
Count broken chains and retain the first failing piece and sequence in the register. A
header without any event is a break at position one. It contributes no walked chain or event.
This keeps the register's events_walked >= chains_walked invariant without inventing an event.

Only a finished walk appends evidence. A broken chain raises one P1 alarm per run, with no
personal details and no dependency on the relay. Complete the report, then signal failure.
An interrupted walk leaves no completion record. Each deliberate rerun records its own scope.
No chain is repaired or rewritten. A missing daily report needs attention on the monitoring
page (4.14).

At each quarterly restore, run the full walk on the restored DM-07 database. The command
requires a separate database with a restore name, reads it as the existing application role
and writes the result into the live verification register. Operations must independently
check the origin of that restore. A name is not proof of the backup. See
`docs/runbooks/provenance-verification.md`. The deployment restore drill remains 4.04.
