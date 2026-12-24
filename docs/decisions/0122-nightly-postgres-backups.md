# 0122 · Stage encrypted PostgreSQL backups on a dedicated cluster

21 December 2026 · Codex · **Option C confirmed by Swayam on 25 December 2026** · 4.01, plan §B13

Run encrypted PostgreSQL backups automatically each night and archive changes between
backups for point-in-time recovery. Production storage, key custody, retention and a
restore drill remain pending.

Run the nightly timer at 01:00 India time. Use the PostgreSQL 16 tools inside the
pinned server image. Require the expected system identifier, the production list of
19 Kalakar databases and the configured archive command. Production excludes Campaign.
Dump each database separately. Include a physical base backup for point-in-time recovery
because a logical dump cannot replay WAL. Store each archived WAL file separately, with
the cluster identifier in its name. A repeated archive request can succeed only with
matching source and archived file checksums. Never replace a published set.

Stream into OpenSSL CMS with AES-256-GCM and an RSA-OAEP recipient. Only an operations
public certificate belongs on the server. The private key must be recoverable separately.
Publish an encrypted set by a same-filesystem rename after all producers, encryption and
checksums succeed. Monitor staging capacity and WAL accumulation. No automatic deletion,
no production setup and no private key on the laptop. The real destination, access,
retention, independent integrity evidence and restore drill remain 4.03–4.04.

See `docs/runbooks/backups.md`. The synthetic probe has its own ephemeral key and no
network access. It never touches the development cluster or an existing Docker volume.
