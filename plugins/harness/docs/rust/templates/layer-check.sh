#!/usr/bin/env bash
# Layer and naming checks for CLEAN_ARCHITECTURE.md §3–4 and CODE_STYLE.md §2.
# Same script locally (before a PR into develop) and in CI (rust-ci.yml).
# Usage: bash layer-check.sh [repo-root]
# Scans src/ and crates/*/src/ (single crate or workspace). Exit 0 clean, 1 violations, 2 usage.
set -u
cd "${1:-.}" || exit 2
roots=$(ls -d src crates/*/src 2>/dev/null)
[ -n "$roots" ] || { echo "layer-check: no src/ or crates/*/src/ in $(pwd)" >&2; exit 2; }
IFS=$'\n'
all=$(find $roots -name '*.rs')
fail=0

# report <rule> <grep output>
report() {
  [ -n "$2" ] || return 0
  printf '%s\n' "$2" | sed "s|^|$1: |"
  fail=1
}

# scan <rule> <path regex> <path regex is: in|out> <line regex> [allowed line regex]
scan() {
  local files
  if [ "$3" = in ]; then files=$(printf '%s\n' "$all" | grep -E "$2"); else files=$(printf '%s\n' "$all" | grep -vE "$2"); fi
  [ -n "$files" ] || return 0
  # shellcheck disable=SC2086 # file list split on newlines (IFS)
  report "$1" "$(grep -nE "$4" $files /dev/null | grep -vE "^[^:]+:[0-9]+:[[:space:]]*//" | grep -vE "${5:-^$}")"
}

# sqlx only in repository/ and db/ (any depth: src/<domain>/<sub>/repository/, crates/repository/); elsewhere only the
# status enum's derive and #[sqlx(...)] attributes (and #[sqlx::test]). usecase, workers and errors.rs use db:: aliases.
# Matches code paths (sqlx::, use sqlx) so log filters like "sqlx=warn" and prose comments are not flagged.
# shortcut: a string literal containing "sqlx::" is still flagged; strip literals if that shows up in practice.
scan "sqlx outside repository/db" '/(repository|db)(/|\.rs$)' out '\bsqlx::|\buse[[:space:]]+sqlx\b' \
  ':[[:space:]]*#\[(derive\(.*sqlx::Type|sqlx\(|sqlx::test)'

# HTTP stays in handler/app/http: no axum or StatusCode in usecase, repository, support, or the core/repository crates.
scan "HTTP type outside the HTTP boundary" '/(usecase|repository|support)(/|\.rs$)|^crates/(core|repository)/' in '\b(axum|StatusCode)\b'
# integrations/ may name reqwest::StatusCode for response classification, but never axum.
scan "axum in integrations" '/integrations/' in '\baxum\b'

# External HTTP clients only in integrations/<provider>/. A single-crate library (src/lib.rs, no main.rs or src/bin/)
# keeps providers in src/<provider>/, so there reqwest is allowed anywhere in src/ except support/.
if [ -f src/lib.rs ] && [ ! -f src/main.rs ] && [ ! -d src/bin ]; then
  scan "reqwest outside integrations" '/integrations/|^src/' out '\breqwest\b'
  scan "reqwest in support" '^src/(.*/)?support(/|\.rs$)' in '\breqwest\b'
else
  scan "reqwest outside integrations" '/integrations/' out '\breqwest\b'
fi

# Role names only: no utils/helpers/common/misc modules (shared helpers go to support/).
report "forbidden module name (use support/ or a role name)" \
  "$(find $roots \( -name utils -o -name helpers -o -name common -o -name misc \
     -o -name utils.rs -o -name helpers.rs -o -name common.rs -o -name misc.rs \))"
scan "forbidden module name (use support/ or a role name)" '.' in \
  '^[[:space:]]*(pub(\([^)]*\))?[[:space:]]+)?mod[[:space:]]+(utils|helpers|common|misc)\b'

# Status values reach SQL only as bind parameters (CODE_STYLE §2). Migrations live outside src/ and are not searched.
# Add the column names your repo uses for statuses.
# shellcheck disable=SC2086
report "status literal in SQL (bind the enum)" \
  "$(grep -rniE --include='*.rs' --include='*.sql' "\b(status|state|kind)[[:space:]]*(=|<>|!=|in[[:space:]]*\()[[:space:]]*'" $roots)"

[ "$fail" = 0 ] || echo "layer-check: violations above (CLEAN_ARCHITECTURE §3–4, CODE_STYLE §2)" >&2
exit "$fail"
