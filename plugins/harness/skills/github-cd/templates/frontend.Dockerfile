# syntax=docker/dockerfile:1
# Files-only release image for one static frontend (Vite SPA or Next.js `output: 'export'`), built by
# frontend-release.yml. Copy to the repo root as Dockerfile. The final image holds only /dist and an installer;
# nginx serves the files and never restarts for a frontend release (files-cd.yml):
#   SERVE=host    copy-assets.sh on the server runs `cp` from the image (--entrypoint cp) into web/<target>/.
#   SERVE=volume  a one-shot compose service runs this image's ENTRYPOINT with a named volume at /dst and
#                 RELEASE=<tag>: /dist → /dst/releases/<tag>, /dst/current swapped, the last KEEP kept.
#                 Without the ENTRYPOINT `compose run <target>-assets` would copy nothing.
# Add a .dockerignore with at least: node_modules, dist, out, .next, .git, .env* (no secrets in the image).
# One Dockerfile for every target: BUILD_CMD and OUT_DIR pick the app (monorepo: `pnpm --filter mall build`).
FROM node:24-alpine AS build
WORKDIR /src
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
ARG BUILD_CMD="pnpm build"
# Public build-time values only (VITE_*, NEXT_PUBLIC_*): anyone can read them in the shipped bundle.
# Never secrets. Space-separated KEY=VALUE pairs, written where Vite and Next.js read production env.
# shortcut: values cannot contain spaces; pass a file through a BuildKit secret if one ever needs them.
ARG BUILD_ENV=""
RUN for kv in $BUILD_ENV; do echo "$kv"; done > .env.production.local && sh -c "$BUILD_CMD"

FROM alpine:3.22
ARG OUT_DIR=dist
COPY --from=build /src/${OUT_DIR} /dist
COPY --chmod=755 <<'SH' /usr/local/bin/install-assets
#!/bin/sh
set -eu
id=${RELEASE:?set RELEASE to the image tag}
keep=${KEEP:-5}
rel=/dst/releases/$id
mkdir -p /dst/releases
if [ ! -d "$rel" ]; then
  tmp=$(mktemp -d /dst/releases/.tmp.XXXXXX)
  cp -a /dist/. "$tmp/"
  chmod 755 "$tmp"
  mv "$tmp" "$rel"
fi
touch "$rel" # pruning orders by deploy time
ln -sfn "releases/$id" /dst/current.new
mv -Tf /dst/current.new /dst/current
echo "current -> $id"
ls -1t /dst/releases | tail -n +"$((keep + 1))" | while read -r old; do
  [ "/dst/releases/$old" -ef /dst/current ] || rm -rf "/dst/releases/$old"
done
SH
ENTRYPOINT ["install-assets"]
