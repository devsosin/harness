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
- **Lints**: if `Cargo.toml` has no `[lints]` (or `[workspace.lints]`) table and there is no `clippy.toml`, **suggest** applying harness `docs/rust/templates/lints.toml`, `clippy.toml` and `rust-ci.yml` (the comments in each say how, including the workspace form). It changes the repo's code checks, so it goes through the repo's issue/PR flow after the user agrees; CLAUDE.md does not wait for it.
- **Branches**: `develop` is the working line and the GitHub default branch; `deploy` is the checked release candidate whose images get built; the production branch (`main` or `master`, per repo) is what runs in production. Work branches start from `develop` and PRs target `develop`; a release is a PR `develop` → `deploy`, then a PR `deploy` → production branch with no other changes. With `develop` as the default branch, the harness `implement`/`github-pr` skills base on it unchanged and `Closes #N` still closes issues on merge (GitHub closes only on the default branch). For a new repo, create both branches and set the default branch after the user agrees — it is a repo setting.
- **CI** ([templates/rust-ci.yml](../../../../docs/rust/templates/rust-ci.yml)) runs once per release — on the PR `develop` → `deploy` and by hand — because Actions minutes are billed; it never runs on PRs into `develop` or on `deploy` pushes (with CD, release.yml's `gate` reuses its result). PRs into `develop`: run `verify` locally **before** opening the PR; it is the only gate. PRs into `deploy`: after opening, watch the GitHub CI result (`gh pr checks <n> --watch`); on failure fix, push and watch again (github-pr skill §4). A hotfix (`hotfix/<name>` from `deploy`, PR into `deploy`) gets no CI: local `verify` is its check, and release's `gate` lets it through with a warning. Merge `deploy` back into `develop` (PR, local `verify`, no CI) before the next release PR, or `gate` stops that release (github-cd skill "Release"). A PR into `deploy` from any other branch: run `rust` by hand on it (`gh workflow run rust.yml --ref <branch>`) before merging. Library repos (no deploy flow) use [templates/rust-lib-ci.yml](../../../../docs/rust/templates/rust-lib-ci.yml) instead: manual, `v*` tags and a weekly `minimal-versions`, nothing on PRs.
- **CD is not part of init.** Init sets up the branches and CI only and asks nothing about deploys. When a repo needs release images and server deploys, use the `harness:github-cd` skill — it asks the deploy questions, copies the release/cd templates and writes the CLAUDE.md `## Deploy` section.
- **Checks** (same as `verify` + `code_order` in `.claude/github-issue.yml`; required locally before **every** PR, CI only re-checks at release): `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` (workspace: `cargo clippy --workspace --all-targets -- -D warnings`), `cargo test` (workspace: `--workspace`), and the item order check (`harness:code-order` skill) on the same paths as the CI `Item order` step (`src`, plus the `tests`, `examples`, `benches` that exist). CI fails on item order too, so it is a local check, not CI-only. When writing `.claude/github-issue.yml`, set `code_order: { rust: [<those paths>] }`. Repos with a DB add the DB tests and `cargo sqlx prepare --check` to `verify` as required (server/README.md "Commands"); `sqlx prepare --check` never runs in CI.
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

`develop` (default branch) ← work branches `<type>/<id>-<summary>`; PRs target `develop`. Release: PR `develop` → `deploy`; CI (`.github/workflows/rust.yml`) runs on that PR. Then PR `deploy` → `<main|master>` with no other changes.

## Checks

| Command | What |
|---|---|
| `cargo fmt --check` | format |
| `cargo clippy <--workspace> --all-targets -- -D warnings` | lint (`[lints]` in `Cargo.toml`, `clippy.toml`) |
| `cargo test <--workspace>` | tests |
| `harness:code-order` skill on `<src tests ...>` | item order (CODE_STYLE §7); a reorder is its own `style:` commit |

`develop` PRs: run all of these, item order included, before opening the PR. `deploy` PRs: watch GitHub CI after opening (`gh pr checks <n> --watch`).

Refactoring: clippy → find references → `ponytail:ponytail-audit` (Skill tool) → Graphify only if needed (output in `/tmp`).
````
