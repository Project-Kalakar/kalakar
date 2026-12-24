# 0112 · Disposable database storage and ownership

21 December 2026 · Codex · **Option C confirmed by Swayam on 24 December 2026**

Automatically remove only temporary resources verified to belong to the current test run.
Attempt cleanup after failures and interruptions where possible. Keep test reports and
error logs. Leave historical volumes, development databases and other projects untouched.

The data-model runner used `docker rm -f`. The PostgreSQL image declares one volume and the
MongoDB images declare two. Removing only a container can leave its anonymous storage behind.
The MongoDB helper also removed whatever already had the requested name.

Mount tmpfs over all three paths for temporary servers and clients. Detached servers use
`--rm` and an in-container one-hour fallback lifetime if the client disappears. Keep PID 1
as the database after setup, so both existing readiness and clock checks still work.
Every suite gets a fresh random owner. An EXIT trap finds only that owner's test resources,
verifies both labels and removes by full ID with `rm -fv`. A separate launch label scopes
failed manual MongoDB startup. A collision must fail. HUP, INT and TERM on the coordinator
also stop the active workers. A cleanup error fails an otherwise successful run. Keep the
original failure, setup and raw output, with a separate server log. SIGKILL cannot run traps.

For separate manual Mongo commands export a fresh `KLK_TEST_OWNER=$(openssl rand -hex 16)`
once per server, then use the same shell for up, apply, suite, check, clock and down. The
single command `all` creates its own owner and stops after checking. The runner needs Bash
5.1 or later for `wait -n -p`.

The integration suites and Playwright share `@kalakar/testing`. Testcontainers 12.2.2
removes volumes on stop and failed readiness, and Ryuk covers its session on process exit.
Leave reuse off and Ryuk enabled. Cover MongoDB's config path and both legacy shell paths
as well. Release MinIO on a failed follow-up probe and PostgreSQL even if a pool fails to end.
The Atlas and development bootstrap clients already use automatic removal and now mask
their unused data paths too. Compose's persistent services and volumes are unchanged.

Run the fake CLI probes and live cancellation and failure probes in data-model CI. Inspect
new image volume declarations on upgrades. Never sweep old containers or volumes by age,
name prefix, size or dangling status.
