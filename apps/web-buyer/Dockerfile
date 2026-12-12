# The buyer site (checklist 1.73). Built from the repository root:
#   docker build -f apps/web-buyer/Dockerfile -t kalakar/web-buyer .
# It reads the buyer BFF at BUYER_API_ORIGIN (the seed host), on the server only.
#
# The base is pinned by digest (decision 0003), as the seed host's: Node 26.13.1.

FROM node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS build
RUN npm install --global --ignore-scripts pnpm@12.23.0
WORKDIR /app
COPY . .
# Next.js's own server and only the files it traces (output "standalone"); no telemetry.
ENV NEXT_OUTPUT=standalone NEXT_TELEMETRY_DISABLED=1
RUN pnpm install --frozen-lockfile --filter "@kalakar/web-buyer..." --filter kalakar \
 && pnpm --filter "@kalakar/web-buyer..." run build

FROM node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3100 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build --chown=root:root /app/apps/web-buyer/.next/standalone ./
COPY --from=build --chown=root:root /app/apps/web-buyer/.next/static ./apps/web-buyer/.next/static
COPY --from=build --chown=root:root /app/apps/web-buyer/public ./apps/web-buyer/public
# Not root: the site writes nothing to its own image.
USER node
EXPOSE 3100
HEALTHCHECK --interval=10s --timeout=6s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3100) + '/favicon.svg').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/web-buyer/server.js"]
