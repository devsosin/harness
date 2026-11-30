# Release image for one binary, built by rust-release.yml. Copy to the repo root.
# Add a .dockerignore with at least: target, .git, .env* (secrets must never enter the image).
# Workspace: one image per deploy unit, BIN = the member's binary name (--build-arg BIN=api).
# shortcut: dependencies rebuild on every release (COPY . . busts the layer cache); add cargo-chef if releases get slow.
# Build and runtime must use the same Debian release (trixie here); a newer build glibc fails at start
# with `GLIBC_2.xx not found`.
FROM rust:1.99-trixie AS build
ARG BIN
WORKDIR /src
# sqlx: build from the committed .sqlx/ metadata, no DB at build time. Harmless without sqlx.
ENV SQLX_OFFLINE=true
COPY . .
RUN cargo build --release --locked --bin "$BIN" && cp "target/release/$BIN" /app

FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 app
COPY --from=build /app /usr/local/bin/app
USER app
# CMD, not ENTRYPOINT, so compose `command:` (e.g. the migrate service) replaces it whole.
CMD ["app"]
