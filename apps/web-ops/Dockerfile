# The hub console (checklist 2.50). Built from the repository root:
#   docker build -f apps/web-ops/Dockerfile -t kalakar/web-ops .
# Its built files, served by serve.mjs. The reverse proxy in front of it (task 1.65) sends /api to the
# seed host on the same origin, as the console's cookies require (decisions 0025, 0078).
#
# The base is pinned by digest (decision 0003), as the seed host's: Node 26.13.1.

FROM node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS build
RUN npm install --global --ignore-scripts pnpm@12.23.0
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile --filter "@kalakar/web-ops..." --filter kalakar \
 && pnpm --filter "@kalakar/web-ops..." run build

FROM node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5
ENV NODE_ENV=production PORT=3300
WORKDIR /app
COPY --from=build --chown=root:root /app/apps/web-ops/dist ./dist
COPY --from=build --chown=root:root /app/apps/web-ops/serve.mjs ./serve.mjs
USER node
EXPOSE 3300
HEALTHCHECK --interval=10s --timeout=6s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3300) + '/').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "serve.mjs"]
