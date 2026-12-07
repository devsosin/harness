# Library crate CLAUDE.md

For API client libraries and other crates used by other crates or repos. Common parts (toolchain, lints, checks, refactoring order) come from [../README.md](../README.md). Layout: harness `docs/rust/CLEAN_ARCHITECTURE.md` §3 "API client library".

## Rules to write

- **Public API is a contract**: every `pub` item is used by someone else. Renaming or removing one is a breaking change — find its references in the dependent repos first and bump the version.
- **Doc comments** on every public item, with `# Errors` / `# Panics` where they apply. Turn on the library-only lints commented in `lints.toml` (`missing_docs`, `missing_errors_doc`, `missing_panics_doc`, `print_stdout`, `print_stderr`).
- **Versions and tags**: version in `Cargo.toml` follows semver; each release is a git tag `v<x.y.z>`. Dependents pin a git `rev` (or tag) and commit `Cargo.lock`; they update through their own issue/PR, not by editing this repo.
- Growing public enums are `#[non_exhaustive]` (CODE_STYLE §2).
- Providers live directly in `src/<provider>/` (the library is its integrations; no `integrations/` folder), each with `errors.rs` (provider `pub enum Error`) and `constants.rs`; `src/errors.rs` wraps them into the crate `Error`/`Result`. Shared non-HTTP helpers in `src/support/` (CLEAN_ARCHITECTURE §3).
- **Logging**: `tracing` macros only; no `println!`/`eprintln!`, no subscriber installed (CODE_STYLE §6).
- **Environment variables**: read through one shared helper; each name is a constant of the provider that uses it (CODE_STYLE §1).
- **CI**: harness `docs/rust/templates/rust-lib-ci.yml` — nothing on PRs (local checks are the gate), manual / `v*` tag / weekly `minimal-versions`.
- **Minimal versions**: when a dependency's version bound in `Cargo.toml` changes, run `minimal-versions` locally before the PR, in a throwaway copy so `Cargo.lock` and the tree stay unchanged:

  ```sh
  d=$(mktemp -d) && git ls-files -z --cached --others --exclude-standard | rsync -a --from0 --files-from=- . "$d" && cd "$d"
  cargo +nightly update -Z direct-minimal-versions && cargo +nightly check --workspace --all-features --all-targets
  cd - && rm -rf "$d"
  ```
- Tests that call live services stay `#[ignore]`. No response files captured from a live server; hand-written minimal samples only (CODE_STYLE §8).

## Template

````markdown
# <crate> — <one line: what it wraps or provides>

Used by: <repos / crates>. Workspace context: <folder> in <workspace>; paths outside this repo are *(workspace)*.

## Public API

- Entry: <factory / traits callers use>. Concrete provider types are <exposed | private>.
- Breaking changes: bump the version, tag `v<x.y.z>`, list dependents to update: <repos>.

<Code rules + Checks snippet from rust/README.md>

## Tests

- `cargo test` — unit tests (hand-written response samples). Live calls: `cargo test -- --ignored` (needs <KEY names>, confirm with the user first).
````
