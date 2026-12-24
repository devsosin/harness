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
- **Code rules**: write only the pointer lines from the snippet below — never copy rule text. There are no per-repo exceptions: every Rust repo uses the same names (`<domain>/constants.rs`, `constants.rs`, `support/`, `integrations/<provider>/` (library: `src/<provider>/`), `db/`), so CLAUDE.md has **no folder map** — one line says to find things by those names with grep (CLEAN_ARCHITECTURE §8).
- **Structure guard**: for stronger enforcement than the rule line, **suggest** a repo script (`scripts/check-*.sh`, added to `verify`) that fails on `const` outside `constants.rs`, oversized files and oversized inline test modules. Same flow as lints: issue/PR after the user agrees.
- **Lints**: if `Cargo.toml` has no `[lints]` (or `[workspace.lints]`) table and there is no `clippy.toml`, **suggest** applying harness `docs/rust/templates/lints.toml`, `clippy.toml`, `rust-ci.yml` and (services) `verify.sh` (the comments in each say how, including the workspace form). It changes the repo's code checks, so it goes through the repo's issue/PR flow after the user agrees; CLAUDE.md does not wait for it.
- **Build time**: a workspace whose dev builds are slow and has no `[profile.dev]` → **suggest** `[profile.dev] debug = "line-tables-only"` and `[profile.dev.package."*"] debug = false` (less to generate and link; backtraces keep line numbers, a debugger loses variables). Same flow as lints. Measure with `cargo build --timings` before anything bigger.
- **Branches**: `develop` is the working line and the GitHub default branch; `deploy` is the checked release candidate whose images get built; the production branch (`main` or `master`, per repo) is what runs in production. Work branches start from `develop` and PRs target `develop`; a release is a PR `develop` → `deploy`, then a PR `deploy` → production branch with no other changes. With `develop` as the default branch, the harness `implement`/`github-pr` skills base on it unchanged and `Closes #N` still closes issues on merge (GitHub closes only on the default branch). For a new repo, create both branches and set the default branch after the user agrees — it is a repo setting.
- **Verify and CI**: local verify is the merge condition for **every** PR, the release PR `develop` → `deploy` included — Actions minutes are billed, so GitHub runs no checks on PRs or pushes. Services copy [templates/verify.sh](../../../../docs/rust/templates/verify.sh) to `scripts/verify.sh` (`verify: [scripts/verify.sh]` in `.claude/github-issue.yml`): the same steps as CI in the same order plus `cargo sqlx prepare --check`, a fresh PostgreSQL 16 per run for repos with `migrations/`, no second run for code that already passed, and a summary to paste into the PR body. [templates/rust-ci.yml](../../../../docs/rust/templates/rust-ci.yml) is manual only (`gh workflow run rust.yml --ref <branch>`, a clean-machine check); keep its steps and verify.sh in step. With CD, release.yml's `gate` only checks that the `deploy` commit came from a merged PR with the same tree, and the image build proves the release binary compiles (github-cd skill). A hotfix (`hotfix/<name>` from `deploy`, PR into `deploy`) passes `scripts/verify.sh` like any PR; merge `deploy` back into `develop` (PR, verify) before the next release PR, or `gate` stops that release (github-cd skill "Release"). Library repos (no deploy flow) use [templates/rust-lib-ci.yml](../../../../docs/rust/templates/rust-lib-ci.yml) instead: manual, `v*` tags and a weekly `minimal-versions`, nothing on PRs.
- **CD is not part of init.** Init sets up the branches and CI only and asks nothing about deploys. When a repo needs release images and server deploys, use the `harness:github-cd` skill — it asks the deploy questions, copies the release/cd templates and writes the CLAUDE.md `## Deploy` section.
- **Checks** (same as `verify` + `code_order` in `.claude/github-issue.yml`; `scripts/verify.sh` runs them all; required locally before **every** PR, CI never runs them on its own): `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` (workspace: `cargo clippy --workspace --all-targets -- -D warnings`), `cargo test` (workspace: `--workspace`), and the item order check (`harness:code-order` skill) on the same paths as the CI `Item order` step (`src`, plus the `tests`, `examples`, `benches` that exist). Item order is part of verify, not a separate review step. When writing `.claude/github-issue.yml`, set `code_order: { rust: [<those paths>] }`. Repos with a DB also run the DB tests and `cargo sqlx prepare --check` (verify.sh does both on its own fresh DB; server/README.md "Commands"); `sqlx prepare --check` never runs in CI.
- **Refactoring check order** — cheapest and most exact first:
  1. `cargo clippy` with the template lints (long functions, unwraps, globs …)
  2. rust-analyzer, if installed: find references (LSP) before renaming, moving or deleting a public item; then grep for what LSP cannot see (macro input, SQL files, docs)
  3. `ponytail:ponytail-audit` (run it through the Skill tool) for meaning-level duplication and design (refactoring only — not per task or PR, it is costly)
  4. Graphify only when the module graph itself is the question; write its output under `/tmp`, never into the repo

## Snippet for the repo CLAUDE.md

Every Rust repo CLAUDE.md gets these lines (the shape doc adds its own sections):

````markdown
## Code rules

Code rules: harness `docs/rust/CODE_STYLE.md` and `CLEAN_ARCHITECTURE.md` (`docs/REPO_ARCHITECTURE.md` wins for layout).
Find before you create: constants, helpers and external clients live under fixed names — grep `src/<domain>/constants.rs`, `src/constants.rs`, `src/support/`, `src/integrations/` (library: `src/<provider>/`) (CLEAN_ARCHITECTURE §8).
Before a new feature or domain, look at an existing one of the same kind and follow its folder structure.

## Branches

`develop` (default branch) ← work branches `<type>/<id>-<summary>`; PRs target `develop`. Release: PR `develop` → `deploy`, then PR `deploy` → `<main|master>` with no other changes. GitHub runs no checks on PRs (`.github/workflows/rust.yml` is manual only).

## Checks

| Command | What |
|---|---|
| `scripts/verify.sh` | all of the below in CI order (+ DB tests, `cargo sqlx prepare --check` on a fresh DB); prints the PR body summary |
| `cargo fmt --check` | format |
| `cargo clippy <--workspace> --all-targets -- -D warnings` | lint (`[lints]` in `Cargo.toml`, `clippy.toml`) |
| `cargo test <--workspace>` | tests |
| `harness:code-order` skill on `<src tests ...>` | item order (CODE_STYLE §7); a reorder is its own `style:` commit |

Every PR, the release PR into `deploy` included: `scripts/verify.sh` passes before opening it (again after a push that changes code; code that already passed is not checked twice), and its summary goes into the PR body. It is the merge condition — no CI runs on PRs. While working, run only the crate you change: `cargo check -p <crate>`, `cargo test -p <crate> <name>`.

Refactoring: clippy → find references → `ponytail:ponytail-audit` (Skill tool) → Graphify only if needed (output in `/tmp`).
````
