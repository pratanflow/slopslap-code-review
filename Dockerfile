# syntax=docker/dockerfile:1
#
# One Dockerfile builds all three runtime images. Pick one with --target:
#   docker build --target api    -t slopslap-api .
#   docker build --target worker -t slopslap-worker .
#   docker build --target web    -t slopslap-web .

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
