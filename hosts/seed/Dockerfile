# The seed host (checklist 0.12). Built from the repository root:
#   docker build -f hosts/seed/Dockerfile -t kalakar/host-seed .
# Development: `pnpm dev:host` builds and starts it (infra/compose/compose.yaml).
#
# The base is pinned by digest (decision 0003): Node 26.13.1, as .node-version.

FROM node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS build
# The version in package.json's packageManager. Installed outside the repository, where npm works.
RUN npm install --global --ignore-scripts pnpm@12.23.0
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile --filter "@kalakar/host-seed..." --filter kalakar \
 && pnpm --filter "@kalakar/host-seed..." run build \
 # Then only what it runs on: no TypeScript, no test tools.
 && rm -rf node_modules apps/*/node_modules services/*/node_modules engines/*/node_modules \
      packages/*/node_modules hosts/*/node_modules \
 && CI=true pnpm install --prod --frozen-lockfile --filter "@kalakar/host-seed..." \
 && find . -name '*.ts' -not -path '*/node_modules/*' -delete

FROM node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5
# DM-17's independent audit verifier uses only the standard library (same pin as the suite).
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3=3.13.5-1 \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /app/hosts/seed
COPY --from=build --chown=root:root /app /app
# The development secret store's folder (decision 0023), mounted over by Compose.
RUN install -d -o node -g node /var/lib/kalakar/secrets
# Not root: the program writes nothing to its own image.
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=6s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.HOST_HTTP_PORT || 3000) + '/health/ready').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/main.js"]
