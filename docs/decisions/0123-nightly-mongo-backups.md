# 0123 · Stage five encrypted MongoDB archives

21 December 2026 · Codex · **Option C confirmed by Swayam on 25 December 2026** · 4.02, plan §B13, 0004, 0095

Automatically back up all five MongoDB databases each night. Encrypt each archive and
reject the entire backup set if any database is missing, empty, inaccessible or fails to
back up. Production setup and restore testing remain open.

Use the pinned MongoDB image’s tools in an automatically removed, read-only container
at 03:00 India time. Mask both data paths with tmpfs, keep the client home in memory,
time-bound the run and lock the staging directory. Pass the read-only Atlas URI through a
private configuration file. Check the deployment hostname and database inventory first.
The local synthetic probe accepts only its isolated loopback server.

Include the four original databases plus the separate search projection (0068). Stream
each compressed archive directly to the same public-key encryption and publication
path as PostgreSQL (0122). Fail the set if any database is absent, empty, inaccessible
or its dump fails. These are logical backups, with no guarantee of one common instant
across collections or services. Verify provider permissions, consistency needs, storage,
retention and recovery before enabling the timer. No Atlas operation in development.
