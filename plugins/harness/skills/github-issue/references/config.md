# Repo config `.claude/github-issue.yml`

Holds the rules that differ per repo. It lives at the repo root as `.claude/github-issue.yml` and is committed to that repo. If missing, the skill asks the user once and creates it (SKILL.md §1).

Every key is optional; missing keys use the defaults. Values (label descriptions, `when` text) are written in the repo's language.

```yaml
# Repo to create issues in. Default: `git remote get-url origin` of this folder.
repo: owner/name

# Language of issues, PRs and reports (ko, en …). Default: the repo docs' language.
language: ko

# Title format, using {id} and {summary}.
title_format: "[{id}] {summary}"

# ID prefixes. Empty ([]) means no ID in titles.
id_prefixes: [AUTH, ORDER, ERROR]

labels:
  # Type labels — one per issue.
  type: [bug, enhancement, documentation]
  # Area labels — added when `when` matches. color is 6-digit hex (no #).
  areas:
    - name: "area:auth"
      color: 1d76db
      description: 인증
      when: src/auth/ 가 대상일 때
  # Issues with open user review items. Delete the key to not use it.
  review:
    name: needs-review
    color: d93f0b
    description: 사용자 검토·결정이 필요한 항목이 있음
  # Issues the user put on hold.
  on_hold:
    name: "status:on-hold"
    color: bfbfbf
    description: 사용자 결정으로 보류

# Full check, for "Done when" (optional). Must pass before a merge; without `verify_pr` it runs before the PR (github-pr §1).
# Rust: lints come from [lints] in Cargo.toml + clippy.toml (harness docs/rust/templates). Workspace: add --workspace to clippy and test.
# Rust service with scripts/verify.sh (harness docs/rust/templates/verify.sh): `verify: [scripts/verify.sh]` alone —
# it runs these three plus the DB tests, `cargo sqlx prepare --check` and item order, and prints the PR body summary.
verify:
  - cargo fmt --check
  - cargo clippy --all-targets -- -D warnings
  - cargo test

# Short check to run before a PR instead of `verify` (optional). When set, `verify` runs at merge time, on the PR
# merged with the latest default branch (github-pr §4 "Merging"). Without it, `verify` runs before the PR.
# Only commands the repo has: harness's verify.sh template has no quick mode of its own.
# verify_pr:
#   - scripts/verify.sh --quick

# In-file item order check (code-order skill). Language → paths to check.
# Run with host Node before verify (the installed plugin's script).
# Rust: always set it, with the same paths as the CI "Item order" step (src + existing tests/examples/benches).
# Without it, Rust repos still default to those paths.
code_order:
  rust: [src, tests]

# Environment needed to run verify (optional). implement runs `check` before implementing;
# on failure it brings the environment up with `setup`, else continues with partial verification (draft PR).
# cleanup also uses `setup` as proof that removed things can be recreated — per-issue temp stacks use the same command with `-p <issue ID>`.
# test_env:
#   needs: [PostgreSQL 16 (db in the dev compose), sqlx-cli 0.9]
#   setup: docker compose -f docker-compose.dev.yml up -d db
#   check: docker compose -f docker-compose.dev.yml exec -T db pg_isready
#   env: DATABASE_URL from .env (never print or commit the value)

# Path of an old issue file kept as an ID → GitHub number index (optional). New issues add a line too.
# index_file: docs/OPEN_ISSUES.md

# Date the user settled this config.
decided: 2026-01-01
```

## Syncing labels

Create config labels missing on GitHub. `--force` only updates color and description if the label exists.

```bash
gh label create "<name>" -R <repo> --color <hex> --description "<description>" --force
```

## Changing the config

To add or rename labels, confirm with the user, edit this file, then sync labels. Rename with `gh label edit "<old>" -R <repo> --name "<new>"` so issues keep the label.
