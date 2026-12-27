# One image for one app. The same file on this computer (compose.yaml, `pnpm lw start --docker`) and on the
# internet (`pnpm lw deploy`): the app is the argument.
#
#   docker build --build-arg APP=apps/food -t food .
#
# Only what .dockerignore lets through can be in it: nothing of the person.

FROM node:22-slim AS build
WORKDIR /app
RUN corepack enable
ARG APP
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY patches patches
COPY packages packages
COPY ${APP} ${APP}
ARG BUILD_SHA
# The packages that were downloaded once are kept for the next image. "locked": two images made at the same
# time take turns at the step that holds this cache, so a small computer never builds six apps at once.
#
# One step, that ends by removing what it installed: Docker keeps what each step leaves, for each app and each
# version, and the packages in place are about a gigabyte.
# The built server carries what it needs. All but PGlite, which a build leaves out: never opened here, but
# the server does not start without it.
RUN --mount=type=cache,id=lifewright-pnpm,target=/pnpm,sharing=locked \
    pnpm install --frozen-lockfile --store-dir /pnpm --filter "{./${APP}}..." \
 && pnpm --dir ${APP} run build \
 && mkdir -p ${APP}/.output/server/node_modules/@electric-sql \
 && cp -rL ${APP}/node_modules/@electric-sql/pglite ${APP}/.output/server/node_modules/@electric-sql/ \
 && mv ${APP}/.output /built \
 && find . -name node_modules -prune -exec rm -rf {} + \
 && rm -rf /root/.cache /tmp/*

# Makes the secrets of `docker compose up`, once (tools/lw/first-start.ts)
FROM node:22-slim AS first-start
WORKDIR /lw
COPY tools/lw tools/lw
ENTRYPOINT ["node", "tools/lw/first-start.ts"]

FROM node:22-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build /built ./
USER node
# compose.yaml adds the file of settings to this command (tools/lw/compose.ts); anywhere else they are variables
CMD ["node", "server/index.mjs"]
