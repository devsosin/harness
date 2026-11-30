# Rust repo CLAUDE.md — entry point

Read this first for any Rust repo, then **every** sub-doc that matches the repo's shape:

| Shape | Signs | Read |
|---|---|---|
| Library crate | `[lib]` only, used by other crates or repos | [lib/README.md](lib/README.md) |
| Executable — collector, worker, CLI | `src/main.rs`, no HTTP server | [bin/README.md](bin/README.md) |
| HTTP API server | Axum (or another web framework) in dependencies | [server/README.md](server/README.md) |
| Workspace | `[workspace]` in the root `Cargo.toml`, `crates/*` | each member's doc (e.g. server + worker → `server/` + `bin/`; `core`, `repository` → `lib/`) |

**One deploy unit → one crate. Two or more (server + worker, API + scheduled collector) → one Cargo workspace in one repo** (`crates/`), not separate repos for DB and server code. Layout and dependency rules: harness `docs/rust/CLEAN_ARCHITECTURE.md` §7 "Workspace". For a new repo, ask the user which deploy units exist before picking.

## Common to every Rust repo

- **Toolchain**: Rust 1.99 (edition 2024), host or Docker `rust:1.99-trixie` (check `cargo --version`; without host Rust, write Docker commands).
- **Code rules**: write only the pointer lines from the snippet below — never copy rule text. There are no per-repo exceptions: every Rust repo uses the same names (`<domain>/constants.rs`, `constants.rs`, `support/`, `integrations/<provider>/`, `db/`), so CLAUDE.md has **no folder map** — one line says to find things by those names with grep (CLEAN_ARCHITECTURE §8).
- **Lints**: if `Cargo.toml` has no `[lints]` (or `[workspace.lints]`) table and there is no `clippy.toml`, **suggest** applying harness `docs/rust/templates/lints.toml`, `clippy.toml` and `rust-ci.yml` (the comments in each say how, including the workspace form). It changes the repo's code checks, so it goes through the repo's issue/PR flow after the user agrees; CLAUDE.md does not wait for it.
- **Branches**: `develop` is the working line and the GitHub default branch; `deploy` is the checked release candidate whose images get built; the production branch (`main` or `master`, per repo) is what runs in production. Work branches start from `develop` and PRs target `develop`; a release is a PR `develop` → `deploy`, then a PR `deploy` → production branch with no other changes. With `develop` as the default branch, the harness `implement`/`github-pr` skills base on it unchanged and `Closes #N` still closes issues on merge (GitHub closes only on the default branch). For a new repo, create both branches and set the default branch after the user agrees — it is a repo setting.
- **CI** ([templates/rust-ci.yml](../../../../docs/rust/templates/rust-ci.yml)) runs on PRs into `deploy` only, so it gates each release. PRs into `develop`: run `verify` and `layer-check.sh` locally **before** opening the PR. PRs into `deploy`: after opening, watch the GitHub CI result (`gh pr checks <n> --watch`); on failure fix, push and watch again (github-pr skill §4).
- **CD** (for repos deployed with docker compose on a server): suggest harness `docs/rust/templates/Dockerfile`, `rust-release.yml` (push to `deploy` → the runner builds the Dockerfile and pushes to Docker Hub, tagged by tree hash) and `rust-cd.yml` (push to the production branch → SSH: optional `PRE_DEPLOY` script such as a DB backup, tag recorded in the server's `.tags`, `docker compose pull && up -d`, wait up to `WAIT_SEC` for healthchecks, on failure roll back to `.tags.prev` and fail the job; the server never builds, and rollback does not undo migrations, so keep them backward compatible). PRs into the production branch run nothing. Actions settings: show the user the table at the top of each workflow template — it says which names are **variables** (read as `vars.*`) and which are **secrets** (`secrets.*`); a variable registered as a secret reads as empty. The server-side `docker login` for a private Docker Hub repo is a manual step listed under that table. The server's `compose.prod.yaml` and `.env` are changed by hand, reviewed, before the `deploy` → production branch merge. Same issue/PR flow as the lints.
- **Deploy names — ask every time**, for new and already initialized repos alike (no keeping an existing name without asking), and record the answers in the repo CLAUDE.md `## Deploy`: ① Docker Hub namespace and whether the repos are private ② image name per deploy unit (suggest `<namespace>/<repo-name>-<bin>`, lowercase) ③ production branch, `main` or `master`. The templates use these values: `matrix.include` in `release.yml`, `IMAGES` and `branches: [<production-branch>]` in `cd.yml`, `image:` in `compose.prod.yaml`. The image tag is not asked: it is always the git tree hash (`git rev-parse HEAD^{tree}`), the only value the `deploy` push and the production-branch merge share, since their commit shas differ.
- **Checks** (same as `verify` in `.claude/github-issue.yml`): `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` (workspace: `cargo clippy --workspace --all-targets -- -D warnings`), `cargo test` (workspace: `--workspace`), harness `docs/rust/templates/layer-check.sh` (layer boundaries, module names, status literals in SQL; exit 1 lists violations — for an existing repo, turn that list into an "align structure" issue).
- **Refactoring check order** — cheapest and most exact first:
  1. `cargo clippy` with the template lints (long functions, unwraps, globs …)
  2. rust-analyzer, if installed: find references (LSP) before renaming, moving or deleting a public item; grep only after
  3. `ponytail:ponytail-audit` (run it through the Skill tool) for meaning-level duplication and design (refactoring only — not per task or PR, it is costly)
  4. Graphify only when the module graph itself is the question; write its output under `/tmp`, never into the repo

## Snippet for the repo CLAUDE.md

Every Rust repo CLAUDE.md gets these lines (the shape doc adds its own sections):

````markdown
## Code rules

Code rules: harness `docs/rust/CODE_STYLE.md` and `CLEAN_ARCHITECTURE.md` (`docs/REPO_ARCHITECTURE.md` wins for layout).
Find before you create: constants, helpers and external clients live under fixed names — grep `src/<domain>/constants.rs`, `src/constants.rs`, `src/support/`, `src/integrations/` (CLEAN_ARCHITECTURE §8).

## Branches

`develop` (default branch) ← work branches `<type>/<id>-<summary>`; PRs target `develop`. Release: PR `develop` → `deploy`; CI (`.github/workflows/rust.yml`) runs on that PR, and the merge builds images (`release.yml`). Then PR `deploy` → `<main|master>` with no other changes; the merge deploys (`cd.yml`). Update the server's `compose.prod.yaml`/`.env` by hand before that merge.

## Deploy

| Deploy unit | Image (Docker Hub) |
|---|---|
| `<bin>` | `docker.io/<namespace>/<image>` (<private | public>) |

Production branch: `<main|master>`. Tag: git tree hash (`git rev-parse HEAD^{tree}`), set by `release.yml`, deployed by `cd.yml`.

## Checks

| Command | What |
|---|---|
| `cargo fmt --check` | format |
| `cargo clippy <--workspace> --all-targets -- -D warnings` | lint (`[lints]` in `Cargo.toml`, `clippy.toml`) |
| `cargo test <--workspace>` | tests |
| `bash <harness>/docs/rust/templates/layer-check.sh` | layer boundaries, module names, status literals (`<harness>` = the installed harness plugin; CI fetches it) |

`develop` PRs: run these before opening the PR. `deploy` PRs: watch GitHub CI after opening (`gh pr checks <n> --watch`).

Refactoring: clippy → rust-analyzer find references (if installed) → `ponytail:ponytail-audit` (Skill tool) → Graphify only if needed (output in `/tmp`).
````
