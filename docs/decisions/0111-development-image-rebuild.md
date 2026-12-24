# 0111 · Rebuild the development applications under low disk space

19 December 2026 · Codex · **Option C confirmed by Swayam on 24 December 2026** · local development only

Use a full build by default. If low disk space prevents a full local build, reuse verified
development images only after checking that dependencies and build configuration are unchanged.
Return to standard builds once space permits. Always use clean builds for releases.
Never prune Docker or delete historical volumes or existing project data to make room.

## Recovery on 19 December

The standard Compose build exhausted the remaining space on D: during four dependency downloads.
The active Docker Desktop disk is under `D:\files\Docker files\DockerDesktopWSL`. The old handover
pointed to an empty default directory. No Docker data was pruned.

For this laptop recovery, the previous development images served as runtime bases. There was
no change since the previous running build to the lockfile, package manifests, Next configuration
or Dockerfiles. Copy the compiled output from the clean clone that passed the full check, including
the shop's server and static files. Build through a temporary Compose override, one service at a
time. Tag each development image with the checked revision in its metadata. Use normal Compose
for seeding and startup. Verify the migration, readiness, site routes, scripts and styles.

The repository Dockerfiles remain authoritative. This local recovery can leave old unreferenced
assets in an underlying layer. It is unsuitable for a release or any dependency change. Check actual
disk space and the Docker disk path before the next rebuild. Prefer a fresh standard build once
there is room. Moving Docker storage is Swayam's choice.
