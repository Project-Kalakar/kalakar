# infra

| Folder | What | Stage |
|---|---|---|
| `compose/` | Docker Compose for development: PostgreSQL (one server), MinIO (local S3), the seed host and the apps. MongoDB is on Atlas (decision 0004) | 0 |
| `scripts/` | `bootstrap-pg.sh`, `bootstrap-mongo.sh` (plan §B4), backup and restore | 0 |
| `terraform/` | Cloud infrastructure (placeholder) | later |
| `k8s/` | Kubernetes (placeholder; the seed profile runs on one server) | later |
