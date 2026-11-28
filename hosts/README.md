# hosts

| Folder | What | Stage |
|---|---|---|
| `seed/` | The one program of the seed profile (decision D-47): loads every built service and engine module, binds their contracts in-process, runs the outbox relay, the event archive and the scheduled jobs (plan §B9), and serves the health endpoint | 0 |

Package name: `@kalakar/host-seed`. The host is the one place allowed to import services and
engines, because it loads them; it never reaches into their internals, only their module entry
points.
