# Test environment, generated files, migrations

## Temporary test stack

- Name the compose project after the issue ID: `docker compose -p <id-lowercase> …` (e.g. `-p snd005`). It stays apart from the shared dev DB and other worktrees, and the cleanup skill finds "what this work created" by that name.
- Host port clash → drop ports with an override (`ports: !reset []`) and run inside the container.
- Random passwords for this stack only, passed as process env vars (never edit `.env`). A password file you wrote is deleted at cleanup.
- Record the exact commands (override included): they prove the environment can be recreated. No `test_env` in the config → suggest them as `test_env.setup` in the report.
- Started a stopped shared container (`docker start`)? Note it; cleanup stops it.

## Docker memory

- Before big builds (Rust etc.): `docker info --format '{{.MemTotal}}'`, and `free -m` inside the container.
- Windows Docker Desktop: `memory` in `%USERPROFILE%\.wslconfig` caps the whole VM; when shared, the engine can hang mid-build (`docker ps` stalls or returns 500).
- Under 4GB free → lower parallelism (`cargo … -j 2`) and say so in the report. Restarting Docker/WSL or editing `.wslconfig` changes the user's machine: report it, do not do it.

## Slow checks

Several tasks often share one machine. Full checks that overlap run out of memory or time, fail, and get repeated.

| When | Rust | Frontend |
|---|---|---|
| While working | `cargo check -p <crate>`, `cargo test -p <crate> <name>` | `pnpm vitest related --run <changed files>` (monorepo: `pnpm --filter <package> …`), one e2e spec on one project (frontend `testing.md`) |
| Once, on the commit to push | `verify` | `verify`; full `pnpm e2e` only when a critical flow changed |

- One heavy command at a time per task: no parallel builds or test runs, also not from subagents. Subagents run only the narrow checks.
- Killed (`signal: 9`, exit 137) or timed out is not a test failure: do not repeat it as it was. Lower the parallelism (`-j 2`, `--maxWorkers=2`, `--workers=1`), run it in the background with a log (below), and say so in the report.
- A failed full run: fix it with the narrow command first, then run the full one again.
- Keep caches between runs (`target/`, the pnpm store, browsers). No `cargo clean`, no deleting `node_modules` to be safe.

## Long commands

Run background builds and tests inside the container, logging to a file: `docker exec <c> sh -c '<cmd> > /tmp/run.txt 2>&1; echo exit=$? >> /tmp/run.txt'`. Progress is readable any time; stopping the host-side job does not stop it — stop it inside the container.

## Generated files

- Never write or edit generated files by hand (`.sqlx/` query data, snapshots, lock files, codegen output). Regenerate with their tools per the repo docs and commit them with the change. A tool cannot regenerate one → say so in the PR and keep it draft.
- Schema-derived files (`.sqlx/`) come **from a DB with this PR's migrations applied**: create a temp DB with baseline + all migrations, run `cargo sqlx prepare` / `--check`, drop it. Never alter the shared DB. An offline (`SQLX_OFFLINE=true`) build alone does not verify them.

## Migrations and versioned docs

- Migrations follow the repo's rules (never edit applied files). Pick numbers after checking open PRs. Steps that need production data checks stay as "Needs user review" items, not code.
- Docs many PRs edit (plan version lines, change logs, next CHANGELOG number): touch only if the issue requires it; then merge the latest default branch right before the PR and take the next number. A parallel PR may take the same number → note it in the PR's "Notes".
