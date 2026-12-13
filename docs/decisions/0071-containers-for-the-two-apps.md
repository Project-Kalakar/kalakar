# 0071 · Containers for the buyer site and the staff console

- **Date:** 13 December 2026
- **Decided by:** Claude Code, while the founder was away; **confirmed by the founder** on 13
  December 2026 (0079)
- **Asked for:** task 1.73

## Choices made

1. **The buyer site's image** (`apps/web-buyer/Dockerfile`) holds Next.js's own server and only the files
   Next.js traces (its "standalone" output, asked for by the image's build alone; a local build still serves
   with `next start`). It finds the seed host at `BUYER_API_ORIGIN`, read when a request comes.
2. **The staff console's image** (`apps/web-admin/Dockerfile`) serves the built files with a small server of
   our own (`serve.mjs`), so no web-server image is added: GET and HEAD only, deep links to `index.html`,
   nothing outside `dist/`, security headers, hashed assets kept for good and the page and service worker
   always asked for again.
3. **The console needs `/api/admin` on its own address** (its cookies are SameSite=Strict, decision 0025). At
   deploy the reverse proxy does that (1.65). Until there is one, `serve.mjs` passes `/api/admin` to
   `KALAKAR_ADMIN_API_TARGET`, as Vite's preview does; left unset, it passes nothing.
4. **Both** are on the seed host's pinned Node image, run as a user with no rights, and in Compose are
   read-only with every capability dropped. `pnpm dev:web` starts them with the seed host: the buyer site on
   http://127.0.0.1:3100, the console on http://127.0.0.1:3200. `dev:down`, `dev:ps` and `dev:reset` now include
   them.

## Tried

A whole stack from a fresh clone, under its own project name and with invented secrets: databases
bootstrapped, seeded, five services healthy from one command, every buyer page answering, the console
reaching the host through its own address, and, with the host stopped, the buyer site's own error page and a
502 from the console's API. The stack was then removed with its volumes; the development ones were not
touched.

## Consequences

- The images build Next.js, which fetches its fonts from Google while building (never while serving).
- `web-ops` gets its container at stage 2, as `infra/compose/compose.yaml` says.
