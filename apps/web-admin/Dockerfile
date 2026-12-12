# The staff console (checklist 1.73). Built from the repository root:
#   docker build -f apps/web-admin/Dockerfile -t kalakar/web-admin .
# Its built files, served by serve.mjs. The reverse proxy in front of it (task 1.65) sends /api to the
# seed host on the same origin, as the console's cookies require (decision 0025).
#
# The base is pinned by digest (decision 0003), as the seed host's: Node 26.13.1.

FROM node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS build
RUN npm install --global --ignore-scripts pnpm@12.23.0
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile --filter "@kalakar/web-admin..." --filter kalakar \
 && pnpm --filter "@kalakar/web-admin..." run build

FROM node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5
ENV NODE_ENV=production PORT=3200
WORKDIR /app
COPY --from=build --chown=root:root /app/apps/web-admin/dist ./dist
COPY --from=build --chown=root:root /app/apps/web-admin/serve.mjs ./serve.mjs
USER node
EXPOSE 3200
HEALTHCHECK --interval=10s --timeout=6s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3200) + '/').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "serve.mjs"]
