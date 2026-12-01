# syntax=docker/dockerfile:1
# Runtime nginx image for one static frontend (Vite SPA or Next.js `output: 'export'`), built by
# frontend-release.yml like the files-only image. Copy to the repo root as Dockerfile and deploy it with
# compose-cd.yml (compose pull + up, healthcheck, rollback) — for a server without a shared host nginx, or
# a frontend that should restart as its own container. TLS and /api proxying stay at the edge nginx.
# Add a .dockerignore with at least: node_modules, dist, out, .next, .git, .env* (no secrets in the image).
FROM node:24-alpine AS build
WORKDIR /src
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
ARG BUILD_CMD="pnpm build"
# Public build-time values only (VITE_*, NEXT_PUBLIC_*). Never secrets.
# shortcut: values cannot contain spaces; pass a file through a BuildKit secret if one ever needs them.
ARG BUILD_ENV=""
RUN for kv in $BUILD_ENV; do echo "$kv"; done > .env.production.local && sh -c "$BUILD_CMD"

FROM nginx:1.27-alpine
ARG OUT_DIR=dist
COPY --from=build /src/${OUT_DIR} /usr/share/nginx/html
# SPA fallback; Next.js export: try_files $uri $uri.html $uri/ =404.
COPY <<'NGINX' /etc/nginx/conf.d/default.conf
server {
  listen 80;
  root /usr/share/nginx/html;
  location / { try_files $uri /index.html; add_header Cache-Control "no-cache"; }
  location /assets/ { add_header Cache-Control "public, max-age=31536000, immutable"; }
}
NGINX
HEALTHCHECK CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
