# 0111 · Rebuild the development applications under low disk space

19 December 2026 · Codex · **to be confirmed** · local development only

The standard Compose build exhausted the remaining space on D: during four dependency downloads.
The active Docker Desktop disk is under `D:\files\Docker files\DockerDesktopWSL`. The old handover
pointed to an empty default directory. No Docker data was pruned.

For this laptop recovery only, reuse the previous development images as runtime bases. There is
no change since the previous running build to the lockfile, package manifests, Next configuration
or Dockerfiles. Copy the compiled output from the clean clone that passed the full check, including
the shop's server and static files. Build through a temporary Compose override, one service at a
time. Tag each development image with the checked revision in its metadata. Use normal Compose
for seeding and startup. Verify the migration, readiness, site routes, scripts and styles.

The repository Dockerfiles remain authoritative. This local recovery can leave old unreferenced
assets in an underlying layer. It is unsuitable for a release or any dependency change. Check actual
disk space and the Docker disk path before the next rebuild. Prefer a fresh standard build once
there is room. Moving Docker storage or removing existing project data is Swayam's choice.
