# syntax=docker/dockerfile:1
#
# One Dockerfile builds all four images. Pick one with --target:
#   docker build --target api    -t slopslap-api .
#   docker build --target worker -t slopslap-worker .
#   docker build --target web    -t slopslap-web .
#   docker build --target operations -t slopslap-operations .

ARG NODE_IMAGE=node:26.15.1-bookworm-slim@sha256:4efb752c7d33702f7c9411ee09342c53b41dacc97fa06620593b20c33521bc7c

# ---- Build: install every workspace dependency and compile all apps ----
FROM ${NODE_IMAGE} AS build
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@12.30.1
WORKDIR /repo

# Copy manifests first so dependency installation is cached until they change.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/backend/package.json packages/backend/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

# Copy each backend app with its production dependencies only. The current deploy command would
# need copies of workspace packages in node_modules, which go stale during development.
RUN pnpm --filter @slopslap/api deploy --legacy --prod /out/api \
 && pnpm --filter @slopslap/worker deploy --legacy --prod /out/worker
# The command for migrations is a development dependency.
RUN pnpm --filter @slopslap/backend deploy --legacy /out/operations \
 && cp -r packages/backend/prisma packages/backend/prisma.config.ts /out/operations/

# ---- Runtime images: no build tools, no dev dependencies, non-root user ----
FROM ${NODE_IMAGE} AS api
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY --from=build --chown=node:node /out/api ./
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]

FROM ${NODE_IMAGE} AS worker
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out/worker ./
USER node
CMD ["node", "dist/main.js"]

FROM ${NODE_IMAGE} AS web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
# Next.js standalone output keeps the monorepo layout, so the server lives under apps/web.
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]

# ---- Operations: migrate, back up, and restore the database. Its tools must be as new as the server. ----
# Keep this image in sync with compose.yaml.
FROM postgres:18-bookworm@sha256:d010eedf02d9fddccef1645e12d6ea4154b2b412606e130bc2149740613fcbc0 AS operations
ENV NODE_ENV=production CHECKPOINT_DISABLE=1
WORKDIR /app
COPY --from=build /usr/local/bin/node /usr/local/bin/node
# Node.js needs this library, which the PostgreSQL image does not have.
COPY --from=build /usr/lib/*-linux-gnu/libatomic.so.1 /usr/local/lib/
COPY --from=build /out/operations ./
# Prisma downloads the program that runs migrations. Do it now, so that a release does not depend on the download.
RUN ldconfig && node node_modules/prisma/build/index.js version
USER postgres
ENTRYPOINT []
CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]
