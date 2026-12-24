# 0126 · Recovery and daily checks in Monitoring

24 December 2026 · Codex · **Option C confirmed by Swayam on 25 December 2026** · 4.14, §B9, §B12–13, 0118 and 0122–0123

Show authorised staff website health, financial balance checks, product history checks,
database status, backup status and the last successful recovery test. Keep the dashboard
read-only and distinguish missing reports from successful checks.

Keep the screen read-only. Require audit access at the admin route, the host and Provenance.
Ledger also checks payout viewing. Show the newest trial balance, chain verdict, business
date and run time. Show the newest daily provenance sample separately from any quarterly
walk. Flag overdue evidence against the scheduled starts at 00:30 and 03:45 India time.
A refresh while a job is running can still show the preceding report.

Publish the startup and daily horizon scan in memory. A refresh does not start a scan
or connect to every database. Include each table and last month, using the scheduler's
existing warning window. Report missing bounds and unreadable databases. Finish scanning
the remaining databases, raise an alarm and fail the job on incomplete coverage.
A restart starts without a report. The last month alone cannot prove there are no gaps.

Only operations can attest to an encrypted off-site backup and an isolated, tested
recovery. Accept a signed, deployment-specific report through a read-only mount.
See the backup runbook for the format. Show the report time as well as the last
successful times. No credentials or paths in the response, no private signing key
on the host. A signature establishes the source of the statement. Operations still
has to verify the work, prevent rollback and monitor publication. Development and
test stacks always show no deployment record. Neither 4.03 nor 4.04 is established here.

The incomplete-scan control exposed a scheduler error. Comparing the previous success
time to the current start can misreport a failure at the same instant or after a
clock change. Return the actual run's boolean result to every caller that joined it.
Keep timestamps for health checks and history.
