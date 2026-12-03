# hosts

| Folder | What | Stage |
|---|---|---|
| `seed/` | The one program of the seed profile (decision D-47): loads every built service and engine module, binds their contracts in-process, runs the outbox relay, the event archive and the scheduled jobs (plan §B9), and serves the health endpoint | 0 |

Package name: `@kalakar/host-seed`. The host is the one place allowed to import services and
engines, because it loads them; it never reaches into their internals, only their module entry
points.

The seed host's commands (`node dist/main.js …`):

| Argument | What |
|---|---|
| (none) | Serve: HTTP, the relay, the jobs. Refuses to start on an unseeded database |
| `--seed` | Put in place what must exist before the first request; running it again changes nothing |
| `--first-admin` | Make the first SUPER_ADMIN, once: the email, full name and a one-time password on standard input, a line each |
| `--add-months` | Add the partitions that are due, whatever the day |
| `--run-job <name>` | Run one job once |
