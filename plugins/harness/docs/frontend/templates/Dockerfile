# Files-only release image for one static frontend (Vite SPA or Next.js `output: 'export'`), built by
# frontend-release.yml. Copy to the repo root. The final image holds only /dist; the server copies it out
# (copy-assets.sh) and nginx serves it, so nginx never restarts for a frontend release.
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
