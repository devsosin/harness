# Release image for one binary, built by rust-release.yml. Copy to the repo root as Dockerfile.
# Add a .dockerignore with at least: target, .git, .env* (secrets must never enter the image).
# Workspace: one image per deploy unit, BIN = the member's binary name (--build-arg BIN=api).
# This build only proves the release binary compiles; fmt, clippy, tests, DB tests, `sqlx prepare --check` and
# item order are local verify's job (scripts/verify.sh, required before every PR).
# cargo-chef: dependencies are built in their own layer (cook) from a recipe of the manifests, so a code-only
# change reuses that layer from the gha cache and only the repo's own crates rebuild.
# Build and runtime must use the same Debian release (trixie here); a newer build glibc fails at start
# with `GLIBC_2.xx not found`.
#
# Private git dependencies — the variant: add the netrc secret to the cargo RUN of planner, cook and build:
#   RUN --mount=type=secret,id=netrc,target=/root/.netrc \
#       cargo chef prepare --recipe-path recipe.json
# and uncomment CARGO_NET_GIT_FETCH_WITH_CLI below (cargo then fetches with the git CLI, which reads the netrc).
# release.yml passes the secret (`secrets:` there). Never pass the token as a build-arg: the token exists only
# during those RUNs, never in a layer — `docker history --no-trunc <image> | grep -c x-access-token` prints 0.
#
# Checking a change to this file: without secret mounts it builds anywhere, also inside an agent container
# (`DOCKER_BUILDKIT=0 docker build --build-arg BIN=<bin> .`). With secret mounts BuildKit is required, which the
# agent container's Docker proxy blocks: say so in the PR as not verified, and check the next release run.

FROM rust:1.99-trixie AS chef
# Pinned: a new cargo-chef can change the recipe format. Bump on purpose.
RUN cargo install cargo-chef --version 0.1.78 --locked
WORKDIR /src
# sqlx: build from the committed .sqlx/ metadata, no DB at build time. Harmless without sqlx.
ENV SQLX_OFFLINE=true
# ENV CARGO_NET_GIT_FETCH_WITH_CLI=true

FROM chef AS planner
COPY . .
RUN cargo chef prepare --recipe-path recipe.json

FROM chef AS build
ARG BIN
COPY --from=planner /src/recipe.json recipe.json
# Dependencies only; cached until Cargo.toml / Cargo.lock change.
RUN cargo chef cook --release --locked --bin "$BIN" --recipe-path recipe.json
COPY . .
RUN cargo build --release --locked --bin "$BIN" && cp "target/release/$BIN" /app
# REVISION changes on every release: declare it right before the RUN that uses it. Every RUN after an ARG
# depends on its value, so declared higher up it would invalidate the cook layer on every release.
ARG REVISION=unknown
# /SOURCES (optional): the repo commit and every pinned git dependency rev, readable in the image.
# RUN { echo "revision $REVISION"; grep '^source = "git+' Cargo.lock | sort -u; } > /SOURCES

FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 app
COPY --from=build /app /usr/local/bin/app
# COPY --from=build /SOURCES /SOURCES
USER app
# CMD, not ENTRYPOINT, so compose `command:` (e.g. the migrate service) replaces it whole.
CMD ["app"]
