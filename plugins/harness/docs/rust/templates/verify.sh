#!/usr/bin/env bash
# Local verify for a Rust service — the merge gate for every PR, release PRs (develop → deploy) included.
# GitHub runs no checks on PRs (rust-ci.yml is manual only), so this script is what a PR is merged on.
# Copy to scripts/verify.sh (chmod +x, LF line endings) and run it from the repo root: scripts/verify.sh
#
# Runs the checks of rust-ci.yml in the same order, plus `cargo sqlx prepare --check`:
#   fmt → item order → clippy → test → schema → DB tests → sqlx prepare --check
# Stops at the first failure and names the step; for failed tests it also prints the command that runs only those again
# (with a DB: `scripts/verify.sh --only <cargo test arguments>`, on its own fresh DB; never a verify pass).
# Prints one line per step; a failed step also prints its failing part (at most 100 lines). Full output of the last run:
# harness-verify.log in the git folder of this worktree.
# On success prints a summary for the PR body ("## 검증").
# Code that already passed is not checked again: a pass of committed code is kept in the git folder (all worktrees of
# the repo share it) with its summary and test names, and the next run on the same code prints that summary.
# Where `heavy` is on PATH (agent-hub: builds of the whole machine take turns), a run that has something to check takes
# one turn by itself and keeps it to the end. Do not put `heavy` in front: that waits even when the code already passed.
# Keep the settings below and the schema() step in step with .github/workflows/rust.yml.
#
# DB (repos with migrations/): a fresh PostgreSQL 16 container per run, removed on exit, never a shared DB.
# It is reached on its published 127.0.0.1 port, else on the container IP — inside an agent container the
# docker host's published ports are not reachable (Docker runs behind a proxy), the container IP is.
# Needs: cargo (rustfmt, clippy), node 18+, and for the DB part docker; sqlx-cli is installed when missing.
#
# Environment (all optional):
#   HARNESS_DIR   harness checkout (or its plugins/harness) to take the code-order script from
#   HARNESS_REF   harness ref to download the script from when no local copy is found (default main)
#   VERIFY_DB     auto (default: on when migrations/ exists) | 1 | 0
#   VERIFY_FORCE  1 = run everything even when this code already passed (changed machine)
set -euo pipefail

# ---------- Repo settings ----------
WORKSPACE=(--workspace)          # also fine for a single crate
MIGRATIONS=migrations
PG_IMAGE=postgres:16
SQLX_CLI_VERSION=0.9.0
NOT_CHECKED=(log docs)           # folders no check reads: a change there keeps an earlier pass valid. Remove one that
                                 # code or tests read (include_str!, fixtures)
ORDER_PATHS=()                   # empty: src plus the existing tests, examples, benches (CI "Item order" step)

# Schema the DB tests need — same as the "Schema" step in rust.yml (baseline + migrations in file order).
schema() {
  local f
  for f in "$MIGRATIONS"/*.sql; do
    docker exec -i "$DB_NAME" psql -U postgres -d app -q -v ON_ERROR_STOP=1 -1 < "$f" || return 1
  done
}

# ---------- Runner ----------
SUMMARY=()
TMP=$(mktemp -d)
LOG=$(git rev-parse --git-dir)/harness-verify.log
DB_NAME=""

cleanup() {
  if [ -n "$DB_NAME" ]; then docker rm -f "$DB_NAME" >/dev/null 2>&1 || true; fi
  rm -rf "$TMP"
}
trap cleanup EXIT

# After a failed `cargo test ...`: prints the command that runs only the failed tests again. Cargo stops at the first
# failing target, so that is the one it names. Prints nothing when no test ran (compile error).
rerun_hint() {
  [ "$1 ${2:-}" = "cargo test" ] || return 0
  shift 2
  local target cmd="cargo test" names=() name
  target=$(sed -n "s/.*test failed, to rerun pass [\`']\(.*\)[\`'].*/\1/p" "$TMP/last.log" | tail -n 1)
  [ -n "$target" ] || return 0
  # The names in the last "failures:" list of the output.
  while IFS= read -r name; do names+=("$name"); done < <(awk '
    { sub(/\r$/, "") }
    /^failures:$/ { n = 0; on = 1; next }
    on && /^    [^ ]/ { list[n++] = substr($0, 5); next }
    on && NF { on = 0 }
    END { for (i = 0; i < n; i++) print list[i] }' "$TMP/last.log")
  [ "$USE_DB" = 1 ] && cmd="scripts/verify.sh --only"
  # Same flags as the failed run (features etc.); --workspace would override the -p in the target.
  while [ $# -gt 0 ] && [ "$1" != -- ]; do
    case $1 in --workspace | --all) ;; *) cmd+=" $(printf %q "$1")" ;; esac
    shift
  done
  [ $# -eq 0 ] || shift
  cmd+=" $target"
  if [ $# -gt 0 ] || [ ${#names[@]} -gt 0 ]; then cmd+=" --"; fi
  [ $# -eq 0 ] || cmd+=" $*"
  [ ${#names[@]} -eq 0 ] || cmd+=" --exact$(printf ' %q' "${names[@]}")"
  echo "verify: run only the failed tests again:" >&2
  echo "  $cmd" >&2
}

# The part of a failed step's output that explains it: from the details of the failed tests, else from the first error,
# else the end.
failing_part() {
  local from total max=100
  total=$(wc -l < "$TMP/last.log")
  from=$(grep -n -m 1 '^failures:' "$TMP/last.log" || grep -n -m 1 '^error' "$TMP/last.log" || true)
  from=${from%%:*}
  [ -n "$from" ] || from=$((total > max ? total - max + 1 : 1))
  tail -n "+$from" "$TMP/last.log" | awk -v max="$max" 'NR <= max'
  if [ $((total - from + 1)) -gt "$max" ]; then echo "... $((total - from + 1 - max)) more lines in the full output"; fi
}

# step <name> <command...>: runs it, keeps its output in $TMP/last.log and $LOG, stops the script on failure.
step() {
  local name=$1 start=$SECONDS code=0
  shift
  echo "==> $name: $*" | tee -a "$LOG"
  "$@" > "$TMP/last.log" 2>&1 || code=$?
  cat "$TMP/last.log" >> "$LOG"
  if [ "$code" != 0 ]; then
    failing_part
    echo
    echo "verify: FAILED at step \"$name\" (exit $code). Full output: $LOG" >&2
    rerun_hint "$@"
    exit 1
  fi
  STEP_SECS=$((SECONDS - start))
}

# Sums `test result:` lines of the last step: "<passed> passed, <ignored> ignored".
test_counts() {
  awk '/^test result:/ {
         for (i = 1; i <= NF; i++) { if ($(i+1) ~ /^passed/) p += $i; if ($(i+1) ~ /^ignored/) g += $i }
       } END { printf (p ? "%d passed, %d ignored" : "NOT CHECKED: %d tests ran, %d ignored"), p, g }' "$TMP/last.log"
}

# Pathspecs for everything the checks read.
checked_paths() {
  local p
  printf '%s\n' .
  for p in ${NOT_CHECKED[@]+"${NOT_CHECKED[@]}"}; do printf ':(exclude)%s\n' "$p"; done
}

# Hash of the code and of what else decides the result. Empty (= never reused, never kept) for uncommitted changes and
# for path dependencies outside this folder, whose content git does not know here.
code_key() {
  local paths=() p
  while IFS= read -r p; do paths+=("$p"); done < <(checked_paths)
  [ -z "$(git status --porcelain -- "${paths[@]}")" ] || return 0
  cargo metadata --format-version 1 2>/dev/null | node -e '
    const { packages } = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const path = require("path"), root = require("fs").realpathSync(".");
    const outside = (p) => { const r = path.relative(root, p.manifest_path); return r.startsWith("..") || path.isAbsolute(r); };
    process.exit(packages.some((p) => p.source === null && outside(p)) ? 1 : 0);' 2>/dev/null || return 0
  { git ls-files -s -- "${paths[@]}"; rustc --version; echo "db=$USE_DB flags=${RUSTFLAGS:-}"; } | git hash-object --stdin
}

add() { SUMMARY+=("- \`$1\` — $2 (${STEP_SECS}s)"); }

# The code-order script: HARNESS_DIR → installed harness plugin → download from devsosin/harness.
find_order_script() {
  local rel=skills/code-order/scripts/rust.mjs c
  if [ -n "${HARNESS_DIR:-}" ]; then
    for c in "$HARNESS_DIR/plugins/harness/$rel" "$HARNESS_DIR/$rel"; do
      [ -f "$c" ] && { echo "$c"; return; }
    done
  fi
  local claude=${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins
  c=$(ls -d "$claude"/cache/devsosin-harness/harness/*/"$rel" 2>/dev/null | sort -V | tail -n 1 || true)
  [ -z "$c" ] && [ -f "$claude/marketplaces/devsosin-harness/plugins/harness/$rel" ] &&
    c="$claude/marketplaces/devsosin-harness/plugins/harness/$rel"
  if [ -n "$c" ]; then echo "$c"; return; fi
  local ref=${HARNESS_REF:-main}
  curl -fsSL "https://raw.githubusercontent.com/devsosin/harness/$ref/plugins/harness/$rel" -o "$TMP/rust.mjs"
  echo "$TMP/rust.mjs"
}

start_db() {
  DB_NAME="verify-pg-$$-$RANDOM"
  docker run -d --rm --name "$DB_NAME" -p 127.0.0.1::5432 \
    -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=app "$PG_IMAGE" >/dev/null
}

# Waits for the DB (TCP inside the container: up only after initdb), then picks an address this shell reaches.
wait_db() {
  local i port ip
  for i in $(seq 1 60); do
    docker exec "$DB_NAME" pg_isready -q -h 127.0.0.1 -U postgres -d app && break
    [ "$i" = 60 ] && { echo "PostgreSQL did not become ready" >&2; return 1; }
    sleep 1
  done
  port=$(docker port "$DB_NAME" 5432/tcp | head -n 1 | sed 's/.*://')
  ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "$DB_NAME" | awk '{print $1}')
  for addr in "127.0.0.1:$port" "$ip:5432"; do
    if timeout 3 bash -c ": > /dev/tcp/${addr%:*}/${addr#*:}" 2>/dev/null; then
      export DATABASE_URL="postgres://postgres:postgres@$addr/app"
      echo "DB at $addr"
      return
    fi
  done
  echo "DB container $DB_NAME is not reachable on 127.0.0.1:$port or $ip:5432" >&2
  return 1
}

[ -f Cargo.toml ] || { echo "run from the repo root (no Cargo.toml here)" >&2; exit 1; }

case ${VERIFY_DB:-auto} in
  auto) [ -d "$MIGRATIONS" ] && USE_DB=1 || USE_DB=0 ;;
  *) USE_DB=$VERIFY_DB ;;
esac
USE_SQLX=0
grep -q '^name = "sqlx"$' Cargo.lock 2>/dev/null && USE_SQLX=1

if [ ${#ORDER_PATHS[@]} -eq 0 ]; then
  for d in src tests examples benches; do [ -d "$d" ] && ORDER_PATHS+=("$d"); done
fi

# --only <cargo test arguments>: just these tests, on a fresh DB when the repo has one. Records no pass.
if [ "${1:-}" = --only ]; then
  shift
  : > "$LOG"
  if [ "$USE_DB" = 1 ]; then
    start_db
    export SQLX_OFFLINE=true
    wait_db
    # As in the full run: only the DB tests (--ignored) get the schema.
    case " $* " in *" --ignored "*) step "Schema" schema ;; esac
  fi
  step "Only" cargo test "$@"
  echo
  echo "verify: these tests: $(test_counts). Not a verify pass: run scripts/verify.sh for that"
  exit 0
fi

PASSES=$(git rev-parse --git-common-dir)/harness-verify
KEY=$(code_key)
if [ -n "$KEY" ] && [ -f "$PASSES/$KEY" ] && [ "${VERIFY_FORCE:-0}" != 1 ]; then
  echo "verify: this code already passed, nothing was run (VERIFY_FORCE=1 runs everything)"
  echo "test names: $PASSES/$KEY.tests"
  echo
  echo "---- PR body (## 검증) ----"
  cat "$PASSES/$KEY"
  echo "  - same code at commit \`$(git rev-parse --short HEAD)\`, result reused"
  exit 0
fi

# One turn for the whole run. VERIFY_TURN stops a second re-run: with its queue off, heavy does not set
# AGENT_HUB_HEAVY_HELD. "light" is not a full turn, so it goes through heavy too.
if [ -z "${VERIFY_TURN:-}" ] && [ "${AGENT_HUB_HEAVY_HELD:-}" != 1 ] && command -v heavy >/dev/null 2>&1; then
  rm -rf "$TMP"   # exec does not run the EXIT trap
  VERIFY_TURN=1 exec heavy bash "$0" "$@"
fi

: > "$LOG"
if [ "$USE_DB" = 1 ]; then
  # Start early so PostgreSQL boots while fmt and clippy run. Builds read .sqlx/, as in CI.
  start_db || { echo "verify: FAILED at step \"Start DB\" (docker run $PG_IMAGE)" >&2; exit 1; }
  export SQLX_OFFLINE=true
fi

step "Format" cargo fmt --all --check
add "cargo fmt --all --check" ok

# Before the slow steps: a reorder changes code, so finding it last would repeat them.
ORDER_SCRIPT=$(find_order_script) || { echo "verify: FAILED at step \"Item order\" (code-order script not found)" >&2; exit 1; }
case $ORDER_SCRIPT in
  "$TMP"/*) ORDER_SRC="devsosin/harness@${HARNESS_REF:-main}" ;;
  "${HARNESS_DIR:-//none}"/*) ORDER_SRC="HARNESS_DIR" ;;
  *) ORDER_SRC="local plugin" ;;
esac
step "Item order" node "$ORDER_SCRIPT" "${ORDER_PATHS[@]}"
add "code-order rust.mjs ${ORDER_PATHS[*]} ($ORDER_SRC)" ok

step "Clippy" cargo clippy "${WORKSPACE[@]}" --all-targets -- -D warnings
add "cargo clippy ${WORKSPACE[*]} --all-targets -- -D warnings" ok

# #[sqlx::test] tests run in the plain `cargo test` and need DATABASE_URL, as in CI.
if [ "$USE_DB" = 1 ]; then
  echo "==> Start DB ($PG_IMAGE)"
  wait_db || { echo "verify: FAILED at step \"Start DB\"" >&2; exit 1; }
fi

step "Test" cargo test "${WORKSPACE[@]}"
add "cargo test ${WORKSPACE[*]}" "$(test_counts)"
grep '^test .* \.\.\. ' "$TMP/last.log" > "$TMP/tests" || true

if [ "$USE_DB" = 1 ]; then
  step "Schema" schema
  add "schema: $MIGRATIONS/*.sql on fresh $PG_IMAGE" ok

  step "DB tests" cargo test "${WORKSPACE[@]}" -- --ignored --test-threads=1
  add "cargo test ${WORKSPACE[*]} -- --ignored --test-threads=1" "$(test_counts)"
  grep '^test .* \.\.\. ' "$TMP/last.log" >> "$TMP/tests" || true

  if [ "$USE_SQLX" = 1 ]; then
    if ! cargo sqlx --version >/dev/null 2>&1; then
      step "Install sqlx-cli $SQLX_CLI_VERSION" cargo install sqlx-cli --version "$SQLX_CLI_VERSION" --locked \
        --no-default-features --features postgres,rustls
    fi
    step "sqlx prepare --check" env SQLX_OFFLINE=false cargo sqlx prepare "${WORKSPACE[@]}" --check -- --all-targets
    add "cargo sqlx prepare ${WORKSPACE[*]} --check -- --all-targets" ok
  fi
fi

tree=$(git rev-parse 'HEAD^{tree}')
dirty=""
[ -z "$KEY" ] && [ -n "$(git status --porcelain)" ] && dirty=" + uncommitted changes (commit and re-run before the PR)"

echo
echo "verify: all checks passed"
echo
echo "---- PR body (## 검증) ----"
{
  echo "- \`scripts/verify.sh\` — passed on tree \`${tree:0:12}\` (commit \`$(git rev-parse --short HEAD)\`$dirty), $(rustc --version | cut -d' ' -f1-2)"
  printf '  %s\n' "${SUMMARY[@]}"
} | tee "$TMP/summary"

# Keep the pass, unless a check changed the code or someone edited it meanwhile.
if [ -n "$KEY" ] && [ "$(code_key)" = "$KEY" ]; then
  mkdir -p "$PASSES"
  find "$PASSES" -type f -mtime +14 -delete 2>/dev/null || true
  sort "$TMP/tests" > "$PASSES/$KEY.tests"
  mv "$TMP/summary" "$PASSES/$KEY"
  echo
  echo "test names: $PASSES/$KEY.tests"
fi
