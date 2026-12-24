# 0128 · Exercise encrypted WAL replay on a disposable cluster

24 December 2026 · Codex · **Option C confirmed by Swayam on 25 December 2026** · 4.01, 4.02, 0122–0123

Restore encrypted PostgreSQL test backups in an isolated environment. Verify that the
restored data includes changes through the selected recovery point and excludes later
changes. The production recovery drill remains separate.

Extend the existing offline backup probe. Finish decryption in private temporary
storage before extracting a base or restoring rows. Stop the source and recover
a separate PostgreSQL data directory through a named point in the archive. Check
the original cluster identifier and a row from the base. Check later writes in
every database and exclude a change just beyond the target. Disable archiving on
the restored cluster and never read WAL from the source database directory.

The helper accepts only the probe's private temporary paths and the PostgreSQL 16
segment request. It is unsuitable for deployment, alternate timelines or live
data. The checksums detect mistakes within this fixture. They cannot establish
independent archive integrity. Neither the off-site copy nor the quarterly
deployment drill is satisfied by this test.
