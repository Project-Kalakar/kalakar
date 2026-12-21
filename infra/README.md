# infra

| Folder | What | Stage |
|---|---|---|
| `compose/` | Docker Compose for development: PostgreSQL 16.16 (one server; decision 0011), MinIO (local S3), the seed host and the apps. MongoDB is on Atlas (decision 0004) | 0 |
| `scripts/` | Database setup, suite runners and encrypted backup staging | 0 |
| `tools/` | Node checks run by pnpm and CI: `check-manifest.mjs` (`pnpm manifest:check`), `read-suite-results.mjs` (`pnpm suites:read`), `boundaries-selftest.mjs`; `new-package.mjs` writes a workspace package's standard files | 0 |
| `test-images/` | The four images the data-model suites run in (pinned bases plus `python3` and `libfaketime`); see its README | 0 |
| `terraform/` | Cloud infrastructure (placeholder) | later |
| `k8s/` | Kubernetes (placeholder; the seed profile runs on one server) | later |

## Scripts

Run from Git Bash (on Windows the first `bash` on PATH is WSL's) or on Linux:
`bash infra/scripts/<name>`.

| Script | What |
|---|---|
| `backup.sh` | Encrypted staging for nightly dumps and WAL. See `docs/runbooks/backups.md` before deployment |
| `test-backups.sh` | Exercise staged backups and failure paths in isolated disposable containers |
| `bootstrap-pg.sh` | Plan §B4: every PostgreSQL database and its schema; `--with-campaign` (CI only), `--only DM-nn` |
| `set-pg-passwords.sh` | Every PostgreSQL login role's password from `PGPW_<ROLE>` (plan §B4.4) |
| `dev-db-bootstrap.sh` | The development server in one step: bootstrap, passwords into `.env`, set, proved |
| `bootstrap-mongo.sh` | Throwaway MongoDB 8.0 test servers (replica set of one): apply DM-10/15/16, run their suites (decision 0004) |
| `build-test-images.sh` | Builds `infra/test-images/` |
| `run-suites.sh` | Every data-model suite in its own fresh container; `--clock-ahead` for the clock one year ahead |
