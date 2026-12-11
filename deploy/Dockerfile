# Jornada — production image (API + web app in a single container).
#
# Build from the repository root:
#   docker build -f deploy/Dockerfile -t jornada-app .
# or, as used in production:
#   docker compose -f deploy/docker-compose.yml build app
#
# No "# syntax=" line on purpose: the Dockerfile frontend built into Docker
# Engine 23+ (BuildKit) supports everything used here (COPY --chmod, RUN
# --mount), and the build does not need to pull docker/dockerfile from Docker
# Hub (anonymous pulls are rate limited). Base images can come from a mirror:
#   docker build --build-arg NODE_IMAGE=public.ecr.aws/docker/library/node:22-bookworm-slim ...
# (with Compose: NODE_IMAGE=... in deploy/.env; see docs/DEPLOY-HOSTINGER.md).
#
# No apt-get either: the fonts used by sharp/librsvg to draw the generated
# initials icon are vendored in deploy/fonts (DejaVu Sans + fontconfig file) and
# checked at build time (deploy/fonts/check-render.mjs).
#
# Runtime layout (mirrors the monorepo so default paths keep working):
#   /app/apps/api/package.json          name "@jornada/api" (package-root lookup)
#   /app/apps/api/node_modules          production dependencies only
#   /app/apps/api/dist/server.js        bundled API (esbuild)
#   /app/apps/api/dist/scripts/*.js     migrate, seed, create-platform-admin, generate-vapid
#   /app/apps/api/src/core/db/migrations
#   /app/apps/api/src/modules/<key>/migrations
#   /app/apps/web/dist                  built PWA (WEB_DIST_DIR)
#   /usr/local/share/fonts/jornada      fonts + fonts.conf (FONTCONFIG_FILE)
#   /data/storage                       uploads (STORAGE_DIR, volume)
#
# Debian (glibc) base on purpose: sharp and @node-rs/argon2 ship glibc binaries.

ARG NODE_IMAGE=node:22-bookworm-slim

# -----------------------------------------------------------------------------
# base: Node + pnpm (pinned by "packageManager" in package.json, via corepack)
# -----------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS base
ENV CI=true \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    PNPM_STORE_DIR=/pnpm/store
WORKDIR /repo

# Optional extra CA certificate, only for builds behind a proxy that intercepts
# TLS (corporate networks, sandboxes). NOT needed on a VPS. Passed as a BuildKit
# secret (never stored in a layer):
#   docker build --secret id=extra_ca,src=/path/to/ca.crt ...
# The wrapper exports NODE_EXTRA_CA_CERTS only for the steps that download.
RUN printf '%s\n' '#!/bin/sh' \
      'if [ -s /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi' \
      'exec "$@"' > /usr/local/bin/with-extra-ca \
 && chmod 0755 /usr/local/bin/with-extra-ca

COPY package.json ./
RUN --mount=type=secret,id=extra_ca \
    corepack enable && with-extra-ca corepack install && pnpm --version

# -----------------------------------------------------------------------------
# build: install all workspace deps, build web + api, prepare runtime artifacts
# -----------------------------------------------------------------------------
FROM base AS build

# 1) Download every package listed in the lockfile into the pnpm store.
#    This layer is reused while pnpm-lock.yaml does not change.
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=secret,id=extra_ca \
    with-extra-ca pnpm fetch --frozen-lockfile --store-dir "$PNPM_STORE_DIR"

# 2) Copy the sources and link node_modules from the store.
COPY . .
RUN --mount=type=secret,id=extra_ca \
    with-extra-ca pnpm install --frozen-lockfile --prefer-offline --store-dir "$PNPM_STORE_DIR"

# 3) Build everything (web: tsc + vite; api: esbuild bundle + scripts).
RUN pnpm build

# 4) Fail early, with a clear message, if the build contract is not met.
RUN set -eu; \
    for f in \
      apps/api/dist/server.js \
      apps/api/dist/scripts/migrate.js \
      apps/api/dist/scripts/seed.js \
      apps/api/dist/scripts/create-platform-admin.js \
      apps/api/dist/scripts/generate-vapid.js \
      apps/web/dist/index.html; \
    do \
      if [ ! -f "$f" ]; then echo "ERRO: artefato de build ausente: $f" >&2; exit 1; fi; \
    done

# 5) Collect migration folders, preserving their path relative to the api
#    package root (src/core/db/migrations, src/modules/<key>/migrations).
RUN set -eu; \
    mkdir -p /out/api/src; \
    cd apps/api; \
    for dir in src/core/db/migrations src/modules/*/migrations; do \
      if [ -d "$dir" ]; then \
        mkdir -p "/out/api/$(dirname "$dir")"; \
        cp -a "$dir" "/out/api/$dir"; \
      fi; \
    done; \
    if [ ! -d /out/api/src/core/db/migrations ]; then \
      echo "ERRO: migrações do core não encontradas em apps/api/src/core/db/migrations" >&2; exit 1; \
    fi; \
    find /out/api/src -maxdepth 4 -type d -name migrations | sort

# 6) Production-only node_modules for @jornada/api (no devDependencies).
#    "--legacy" because the workspace does not use inject-workspace-packages.
RUN --mount=type=secret,id=extra_ca \
    with-extra-ca pnpm --filter @jornada/api deploy --prod --legacy --prefer-offline \
      --store-dir "$PNPM_STORE_DIR" /prod/api

# -----------------------------------------------------------------------------
# runtime: slim image, non-root, only what is needed to run
# -----------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    API_ROOT=/app/apps/api \
    WEB_DIST_DIR=/app/apps/web/dist \
    STORAGE_DIR=/data/storage \
    FONTCONFIG_FILE=/usr/local/share/fonts/jornada/fonts.conf

WORKDIR /app/apps/api

# Application files are owned by root (read-only for the app user);
# only /data/storage is writable by "node".
COPY --from=build /prod/api/package.json ./package.json
COPY --from=build /prod/api/node_modules ./node_modules
COPY --from=build /repo/apps/api/dist ./dist
COPY --from=build /out/api/src ./src
COPY --from=build /repo/apps/web/dist /app/apps/web/dist
COPY --chmod=0755 deploy/docker-entrypoint.sh /usr/local/bin/jornada-entrypoint

# Fonts for sharp/librsvg (text of the generated initials icon). The check renders
# text with them and fails the build if only empty boxes come out; as root, it
# also writes the fontconfig cache (/var/cache/jornada-fontconfig), which the app
# then only reads.
COPY deploy/fonts/fonts.conf deploy/fonts/LICENSE deploy/fonts/*.ttf /usr/local/share/fonts/jornada/
RUN --mount=type=bind,source=deploy/fonts/check-render.mjs,target=/tmp/check-render.mjs \
    node /tmp/check-render.mjs

RUN mkdir -p /data/storage && chown -R node:node /data

USER node

VOLUME ["/data/storage"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health',{signal:AbortSignal.timeout(4000)}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

# Default: run migrations, then start the server (see docker-entrypoint.sh).
# Any command passed to the container runs instead (no migrations).
ENTRYPOINT ["jornada-entrypoint"]
CMD []
